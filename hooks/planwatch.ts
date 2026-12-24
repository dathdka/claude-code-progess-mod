import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { PlanState, PlanView, TrackedPlan } from '../types'
import { noteList } from './moments'
import { MAX_BYTES, NO_ANNOUNCED, freshPhases, isCleanPlanPath, parsePlan, planPathOf, plansOf, shouldResetFocus, touchPlanState, withLedgerState, withParsed } from './plan'
import type { Announced } from './plan'
import { appliedPlans } from './planstate'
import { phaseNumber } from './planview'
import { logOnce, readLedger } from './watch'

const planAtom = atom({ plugin: 'task-progress', key: 'plan' } as const, null as PlanState | null)
const viewAtom = atom({ plugin: 'task-progress', key: 'planView' } as const, { view: 'todo', focus: null, pressedAt: 0 } as PlanView)

/** The text last parsed for each tracked plan file, so an unchanged file is not parsed again. */
let planTexts: ReadonlyMap<string, string> = new Map()
let isReadingPlan = false
/** The tracked plans at the end of the last read: when one left the list or the phases shrank, a kept focus index would point into another plan. */
let seenPlans: readonly TrackedPlan[] = []
/** A refresh was asked for while a read was running: the read runs once more. */
let isPlanDirty = false
/** Per tracked plan, its phase names and the phases complete at the last read (a phase is news only when it newly joins them). */
let announced: Announced = NO_ANNOUNCED


/** Module state starts fresh with every registration. */
export function resetPlanWatch(): void {
  planTexts = new Map()
  isReadingPlan = false
  seenPlans = []
  isPlanDirty = false
  announced = NO_ANNOUNCED
}

/** One read of one tracked plan file; a failed read, a file too large, or one without tasks keeps that plan's last parse. */
async function readOnePlan($: EngineInterface, path: string): Promise<void> {
  const text = await $.fs.read(path)
  if (typeof text !== 'string' || text.length > MAX_BYTES) return
  const entry = plansOf(await read($, planAtom)).find(t => t.path === path)
  // the plan left the list while the file was read (the text is discarded), or it is unchanged since its last parse
  if (entry === undefined || (entry.plan !== null && planTexts.get(path) === text)) return
  planTexts = new Map([...planTexts, [path, text]])
  const parsed = parsePlan(text, path.slice(path.lastIndexOf('/') + 1))
  if (parsed !== undefined) await update($, planAtom, s => (s === null ? s : { ...s, plans: withParsed(plansOf(s), path, parsed) }))
}

/** Every tracked plan file and its ledger are read, each failure kept to its own file. */
async function readPlansOnce($: EngineInterface): Promise<void> {
  const paths = plansOf(await read($, planAtom)).map(t => t.path)
  planTexts = new Map([...planTexts].filter(([path]) => paths.includes(path)))
  for (const path of paths) {
    await readOnePlan($, path).catch(error => logOnce($, 'could not read a plan file', error))
    const done = await readLedger($, path)
    if (done !== undefined) await update($, planAtom, s => withLedgerState(s, path, done))
  }
}

/** The tracked plan files are read; a request made during a read makes it run once more, so none is dropped. */
export async function refreshPlan($: EngineInterface): Promise<void> {
  if (isReadingPlan) {
    isPlanDirty = true
    return
  }
  isReadingPlan = true
  try {
    do {
      isPlanDirty = false
      await readPlansOnce($)
    } while (isPlanDirty)
    const plans = plansOf(await read($, planAtom))
    if (shouldResetFocus(seenPlans, plans)) await update($, viewAtom, (v): PlanView => ({ ...v, focus: null }))
    seenPlans = plans
    await announcePhases($)
    await noteList($)
  } catch (error) {
    await logOnce($, 'could not read the plan file', error)
  } finally {
    isReadingPlan = false
  }
  // a touch after the last pass but before the flag was cleared would otherwise wait for the next poll
  if (isPlanDirty) await refreshPlan($)
}

/** Raises one toast per phase that has just become complete; a plan's first read, or a change in its phase names, only sets its baseline. */
export async function announcePhases($: EngineInterface): Promise<void> {
  try {
    const applied = await appliedPlans($) // `announced` is read after the last await: overlapping callers never announce twice
    const { fresh, next } = freshPhases(announced, applied)
    announced = next
    for (const phase of fresh) {
      try {
        $.ui.toast(`Phase ${phaseNumber(phase.index)} ${phase.name} done (${phase.total}/${phase.total})`)
      } catch {
        // a toast is a side effect: it must never throw into the session
      }
    }
  } catch {
    // announcing is a side effect: it must never reach the session
  }
}

/** `/task-progress-plan <absolute .md path>` follows only that plan file and pins it, `off` stops following plans. */
export async function setPlan($: EngineInterface, args: string): Promise<string> {
  const path = args.trim()
  if (path === 'off') {
    await update($, planAtom, () => null)
    await update($, viewAtom, (v): PlanView => ({ ...v, view: 'todo' }))
    planTexts = new Map()
    announced = NO_ANNOUNCED // the next read of a plan is a silent baseline again

    return 'Plan tracking stopped.'
  }
  if (!path.startsWith('/')) return 'Usage: /task-progress-plan <absolute path to a .md plan> | off (the path must be absolute)'
  if (!isCleanPlanPath(path)) return 'The plan must be a Markdown file (.md) whose path has no control characters.'
  planTexts = new Map()
  const now = await $.clock.now()
  await update($, planAtom, () => ({ plans: [{ path, plan: null, lastTouchedAt: now, done: [] }], isPinned: true }))
  await refreshPlan($)

  return `Following ${path}.`
}

/** A tool call touched `path`: when it names a plan file the session also follows it (unless the user pinned one) and reads it at once. */
export async function notePlan($: EngineInterface, tool: string, input: Record<string, unknown>): Promise<void> {
  try {
    const path = planPathOf(tool, input)
    if (path === undefined) return
    // appended inside the update, so two touches in a row both land
    const now = await $.clock.now()
    await update($, planAtom, s => touchPlanState(s, path, now))
    if (plansOf(await read($, planAtom)).some(t => t.path === path)) await refreshPlan($)
  } catch {
    // following a plan is a side effect: it must never reach the tool call
  }
}
