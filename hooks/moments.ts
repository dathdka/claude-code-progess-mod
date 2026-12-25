import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { AccountQuota, Boss, Foe, Item, Omen, Readings, ShowKind, TrackedPlan } from '../types'
import { leavesFor, withSpent } from './burn'
import type { Spent } from './burn'
import { nextBoss } from './boss'
import { strike } from './champions'
import { noteDeed, noteDone } from './deeds'
import { groupsOf, nextFoe } from './foe'
import type { Group } from './foe'
import { WARN_PERCENT } from './gauges'
import { litWindows } from './layout'
import { mergePlans } from './plan'
import { appliedPlans } from './planstate'
import { ownLimits } from './quota'
import { nextDue, withDue } from './show'
import type { Due } from './show'
import { CLEARS_MS, NO_OMEN, RAINS_MS } from './sky'
import { verdictOf } from './verdict'
import { logOnce } from './watch'
import { WINDOWS } from './world'

const tasks = atom({ plugin: 'task-progress', key: 'tasks' } as const, [] as Item[])
const todos = atom({ plugin: 'task-progress', key: 'todos' } as const, [] as Item[])
const quotas = atom({ plugin: 'task-progress', key: 'quotas' } as const, [] as AccountQuota[])
const omenAtom = atom({ plugin: 'task-progress', key: 'omen' } as const, NO_OMEN as Omen)
const foeAtom = atom({ plugin: 'task-progress', key: 'foe' } as const, null as Foe | null)

const bossAtom = atom({ plugin: 'task-progress', key: 'boss' } as const, null as Boss | null)

/** A list shorter than this is done without an awakening, a phase shorter than this falls without a title. */
const MIN_AWAKENING = 3
const MIN_FELLED = 2
/** A storm nobody clears ends by itself. */
const STORM_ENDS_MS = 30 * 60_000
/** A failure in a running storm lets it rain on, without the clouds coming anew. */
const COME_MS = 2000

/** The list at the last look: which tasks were done, and how many there were. */
type Seen = { done: ReadonlySet<string>; total: number; groups: readonly Group[] }
let seen: Seen | undefined
let waiting: Due[] = []
let spent: Spent[] = []
/** What the dragon of a phase is paid for, by the list and the plans at the last look. */
let rewardOf = (phase: string): { key: string; isPlan: boolean } => ({ key: phase, isPlan: false })

export function resetMoments(): void {
  seen = undefined
  waiting = []
  spent = []
}

export function askShow(due: Due): void {
  waiting = withDue(waiting, due)
}

/** The show whose turn it is; it no longer waits. */
export function takeShow(now: number): Due | undefined {
  const { due, rest } = nextDue(waiting, now)
  waiting = rest

  return due
}

/** Whether a show waits for its turn; with `kinds`, one of those. */
export const isShowWaiting = (kinds?: readonly ShowKind[]): boolean => waiting.some(d => kinds === undefined || kinds.includes(d.kind))

/** Drops what waits: nothing moves here. */
export function forgetShows(): void {
  waiting = []
}

const nameOf = ({ label, parent }: Item): string => `${parent ?? ''}/${label}`
const isBeaten = (g: Group): boolean => g.total > 0 && g.done >= g.total

/** The shows due after the list went from `before` to what it is now. */
export function showsFor(before: Seen, items: readonly Item[], groups: readonly Group[], now: number): Due[] {
  const done = items.filter(i => i.status === 'completed')
  const fresh = done.filter(i => !before.done.has(nameOf(i)))
  const isAllDone = items.length > 0 && done.length === items.length
  const felled = groups.filter(g => isBeaten(g) && g.total >= MIN_FELLED && before.groups.some(b => b.key === g.key && !isBeaten(b)))
  const due = { title: '', foundAt: now }
  const to = litWindows(done.length, items.length, WINDOWS.length)
  const from = Math.min(to, litWindows(done.length - fresh.length, items.length, WINDOWS.length))
  if (fresh.length > 0 && isAllDone && items.length >= MIN_AWAKENING) return [{ ...due, kind: 'awaken', from, to }]

  return [...(fresh.length > 0 ? [{ ...due, kind: 'ray' as const, from, to }] : []), ...(felled.length > 0 && !groups.every(isBeaten) ? [{ ...due, kind: 'felled' as const, from: to, to }] : [])]
}

/** The list or the plan may have changed: what is newly done gets its show, and the foe its hit. The first list seen is where the count starts. */
export async function noteList($: EngineInterface): Promise<void> {
  try {
    const now = await $.clock.now()
    const applied = await appliedPlans($)
    const plans = mergePlans(applied)
    // the list is read after the last wait, and compared at once: two calls that overlap must not both find the same task new
    const items = [...(await read($, todos)), ...(await read($, tasks))]
    const groups = groupsOf(items, plans)
    const before = seen
    seen = { done: new Set(items.filter(i => i.status === 'completed').map(nameOf)), total: items.length, groups }
    const shows = before !== undefined && (before.total > 0 || before.groups.length > 0) ? showsFor(before, items, groups, now) : []
    for (const due of shows) askShow(due)
    if (shows.some(s => s.kind === 'ray' || s.kind === 'awaken')) await strike($, now)
    await setFoe($, now)
    rewardOf = phase => rewardKey(phase, items, applied)
    await setBoss($, now)
    await noteDone($, items)
  } catch (error) {
    await logOnce($, 'could not tell what is newly done', error)
  }
}

async function setFoe($: EngineInterface, now: number): Promise<void> {
  const shown = await read($, foeAtom)
  const next = nextFoe(shown, seen?.groups ?? [], now)
  if (next !== shown) await update($, foeAtom, () => next)
}

/** What a dragon is paid for once: the phase of a plan for all sessions that follow the plan, the phase of a list with the tasks it had. */
function rewardKey(phase: string, items: readonly Item[], plans: readonly TrackedPlan[]): { key: string; isPlan: boolean } {
  const own = items.filter(i => i.parent === phase)
  if (own.length > 0) return { key: JSON.stringify([phase, own.map(i => i.label)]), isPlan: false }

  return { key: JSON.stringify([phase, plans.filter(p => p.plan !== null).map(p => p.path)]), isPlan: true }
}

/** The dragon lands, is hit or falls; once it falls its seal is earned. */
async function setBoss($: EngineInterface, now: number): Promise<void> {
  const shown = await read($, bossAtom)
  const next = nextBoss(shown, seen?.groups ?? [], now)
  if (next === shown) return
  await update($, bossAtom, () => next)
  // tasks of a plan alone bring no ray, but they are strikes too
  if (next !== null && (next.hitAt === now || next.fallsAt === now)) await strike($, now)
  if (next === null || next.fallsAt !== now) return
  const { key, isPlan } = rewardOf(next.key)
  await noteDeed($, { kind: 'dragon', key: isPlan ? key : `${await $.session.id()}/${key}` })
}

/** A shell command ended: a test run that failed brings a storm, one that passed clears it. */
export async function noteTest($: EngineInterface, input: unknown, ran: { result?: unknown; text?: string }): Promise<void> {
  try {
    const command = (input as { command?: unknown }).command
    if (typeof command !== 'string') return
    const { stdout, stderr } = (typeof ran.result === 'object' && ran.result !== null ? ran.result : {}) as { stdout?: unknown; stderr?: unknown }
    const output = ran.text ?? (typeof ran.result === 'string' ? ran.result : [stdout, stderr].filter(t => typeof t === 'string').join('\n'))
    const verdict = verdictOf(command, output)
    if (verdict === undefined) return
    const now = await $.clock.now()
    const omen = await read($, omenAtom)
    const isStorm = omen.stormAt !== 0 && omen.clearedAt === 0
    if (verdict === 'fail') await update($, omenAtom, o => ({ ...o, stormAt: isStorm ? Math.max(o.stormAt, now - COME_MS) : now, clearedAt: 0 }))
    else if (isStorm) await update($, omenAtom, o => ({ ...o, clearedAt: now }))
  } catch (error) {
    await logOnce($, 'could not read a test run', error)
  }
}

/** What the session has cost by now: the faster it grows the thicker the leaves fall, as embers when the 5-hour quota is nearly used up. */
export async function noteSpent($: EngineInterface, usd: number | undefined, readings: Readings, now: number): Promise<void> {
  try {
    if (usd !== undefined) spent = withSpent(spent, { at: now, usd })
    const leaves = leavesFor(spent)
    const limit = ownLimits(await read($, quotas), readings.limits).find(l => l.kind === 'five_hour')
    const isEmber = limit !== undefined && limit.percent >= WARN_PERCENT && (limit.resetsAt === undefined || Date.parse(limit.resetsAt) > now)
    const omen = await read($, omenAtom)
    if (omen.leaves !== leaves || omen.isEmber !== isEmber) await update($, omenAtom, o => ({ ...o, leaves, isEmber }))
  } catch (error) {
    await logOnce($, 'could not tell how fast the session spends', error)
  }
}

/** What ends by the clock: a storm that has cleared, or that nobody cleared, and a beaten foe, a fallen dragon. */
export async function settle($: EngineInterface, now: number): Promise<void> {
  const { stormAt, clearedAt } = await read($, omenAtom)
  if (stormAt !== 0 && clearedAt !== 0 && now - clearedAt >= CLEARS_MS) await update($, omenAtom, o => ({ ...o, stormAt: 0, clearedAt: 0 }))
  else if (clearedAt === 0 && stormAt !== 0 && now - stormAt >= Math.max(STORM_ENDS_MS, RAINS_MS)) await update($, omenAtom, o => ({ ...o, clearedAt: now }))
  await setFoe($, now)
  await setBoss($, now)
}
