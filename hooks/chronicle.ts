import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Chronicle, ChronicleRange, ChronicleStep } from '../types'
import { DEFAULT_ACCOUNTS, parseAccounts, withOwnDir } from './accounts'
import { truncate } from './style'
import { configDir } from './sync'
import { logOnce } from './watch'
import { WINDOWS } from './world'

/** A replay takes this long, and its last step then stands a while. */
export const PLAY_MS = 20_000
export const HOLD_MS = 2500
/** The pane is drawn again at most this often while a replay runs. */
const TICK_MS = 250
/** The first read of the logs goes through all of them; this is the longest a run of a command may take. */
export const LOAD_MS = 600_000
/** The exit code of tools/chronicle.py when Pillow is missing. */
const PILLOW_MISSING = 3
const TIMELINE_VERSION = 1
const FIGURES = ['prompts', 'tools', 'edits', 'commits', 'tasks', 'tokens', 'agents'] as const
export const CHRONICLE_USAGE = 'Cách dùng: /task-progress-chronicle [day|month|gif]'
export const IDLE: Chronicle = { state: 'idle', range: 'day', steps: [], startedAt: 0 }

const chronicleAtom = atom({ plugin: 'task-progress', key: 'chronicle' } as const, IDLE as Chronicle)

let accountsConfig = DEFAULT_ACCOUNTS
/** Counts the replays asked for: a load or a ticker of an earlier one does nothing more. */
let current = 0
let isExporting = false

export function configureChronicle(options: Readonly<Record<string, unknown>>): void {
  accountsConfig = typeof options.accounts === 'string' ? options.accounts : DEFAULT_ACCOUNTS
  current = 0
  isExporting = false
}

/** A load that a reload of the mod cut off is over. */
export async function openChronicle($: EngineInterface): Promise<void> {
  if (current === 0 && (await read($, chronicleAtom)).state === 'loading') await update($, chronicleAtom, () => IDLE)
}

function parseStep(value: unknown): ChronicleStep | undefined {
  const step = value as Partial<ChronicleStep> | null
  if (typeof step !== 'object' || step === null || typeof step.label !== 'string') return undefined
  if (![step.t, step.lit, ...FIGURES.map(k => step[k])].every(n => typeof n === 'number' && Number.isFinite(n))) return undefined
  const lit = Math.min(WINDOWS.length, Math.max(0, Math.floor(step.lit as number)))

  return { ...(step as ChronicleStep), lit }
}

/** The steps of what the tool printed; undefined for any other shape, or none. */
export function parseTimeline(text: string): ChronicleStep[] | undefined {
  try {
    const { v, steps } = JSON.parse(text) as { v?: unknown; steps?: unknown }
    if (v !== TIMELINE_VERSION || !Array.isArray(steps) || steps.length === 0) return undefined
    const read = steps.map(parseStep)

    return read.every(s => s !== undefined) ? (read as ChronicleStep[]) : undefined
  } catch {
    return undefined
  }
}

/** What the replay is now: one that has run out, or a load that nobody will finish (a reload), is over. */
export function phaseOf({ state, startedAt }: Chronicle, now: number): Chronicle['state'] {
  const lasts = state === 'playing' ? PLAY_MS + HOLD_MS : LOAD_MS

  return state !== 'idle' && now - startedAt < lasts ? state : 'idle'
}

const indexAt = (c: Chronicle, now: number): number => Math.min(c.steps.length - 1, Math.max(0, Math.floor(((now - c.startedAt) / PLAY_MS) * c.steps.length)))

export function stepAt(c: Chronicle, now: number): ChronicleStep | undefined {
  return phaseOf(c, now) === 'playing' ? c.steps[indexAt(c, now)] : undefined
}

/** The date and as many whole sums as fit, the most telling first. */
export function captionText(step: ChronicleStep, width: number): string {
  const { label, tools, edits, commits, tasks } = step
  const parts = [label, `${tools} lệnh`, `${commits} commit`, `${tasks} việc xong`, `${edits} lần sửa`]
  const fits = parts.map((_, i) => parts.slice(0, i + 1).join(' · ')).filter(text => text.length <= width)

  return fits.at(-1) ?? truncate(label, width)
}

/** The replay as the pane draws it: what runs, and the step of now while it plays. */
export async function replayNow($: EngineInterface, now: number): Promise<{ state: Chronicle['state']; range: ChronicleRange; step: ChronicleStep | undefined }> {
  const c = await read($, chronicleAtom)

  return { state: phaseOf(c, now), range: c.range, step: stepAt(c, now) }
}

function say($: EngineInterface, text: string): void {
  try {
    $.ui.toast(text)
  } catch {
    // a toast is a side effect: it must never throw into the session
  }
}

/** Runs tools/chronicle.py and returns what it printed; undefined, with what is wrong said, when it did not work. */
async function runTool($: EngineInterface, command: 'timeline' | 'gif', range: ChronicleRange): Promise<string | undefined> {
  try {
    const own = await configDir($)
    const { accounts } = parseAccounts(accountsConfig, (await $.env.get('HOME')) ?? '')
    const folders = withOwnDir(accounts, own).flatMap(a => ['--projects', `${a.dir}/projects`])
    const argv = ['python3', `${$.plugin.root}/tools/chronicle.py`, '--index', `${own}/task-progress/chronicle.index`, ...folders, command, '--range', range]
    const ran = await $.process.run(argv, { timeoutMs: LOAD_MS })
    if (ran.exitCode === 0) return ran.stdout
    say($, ran.exitCode === PILLOW_MISSING ? 'Xuất GIF cần thư viện Pillow của python3' : 'Không đọc được nhật ký phiên để xem lại')
    await logOnce($, 'chronicle failed', new Error(ran.stderr.slice(-500)))
  } catch (error) {
    say($, 'Không chạy được python3, hoặc nó chạy quá lâu')
    await logOnce($, 'could not run chronicle', error)
  }

  return undefined
}

/** Draws the pane again as the steps go by, until the replay is over or another one took its place. */
async function tick($: EngineInterface, run: number): Promise<void> {
  try {
    for (let shown = -1; run === current; ) {
      await $.clock.sleep(TICK_MS)
      const c = await read($, chronicleAtom)
      const now = await $.clock.now()
      if (run !== current) return
      if (phaseOf(c, now) !== 'playing') {
        await update($, chronicleAtom, () => IDLE)

        return
      }
      if (indexAt(c, now) === shown) continue
      shown = indexAt(c, now)
      $.ui.invalidate('ui.render')
    }
  } catch (error) {
    await logOnce($, 'the replay stopped', error)
  }
}

/** Reads the timeline and starts playing it, unless the replay was stopped or changed meanwhile. */
async function load($: EngineInterface, range: ChronicleRange, run: number): Promise<void> {
  try {
    const printed = await runTool($, 'timeline', range)
    if (run !== current) return
    const steps = printed === undefined ? undefined : parseTimeline(printed)
    if (steps === undefined) {
      if (printed !== undefined) say($, 'Không đọc được nhật ký phiên để xem lại')
      await update($, chronicleAtom, () => IDLE)

      return
    }
    const startedAt = await $.clock.now()
    await update($, chronicleAtom, (): Chronicle => ({ state: 'playing', range, steps, startedAt }))
    void tick($, run)
  } catch (error) {
    await logOnce($, 'could not start the replay', error)
  }
}

/** A press on a range plays it; on the one that runs, stops it. Returns before the logs are read. */
export async function pressChronicle($: EngineInterface, range: ChronicleRange): Promise<void> {
  try {
    const now = await $.clock.now()
    const c = await read($, chronicleAtom)
    const isStop = phaseOf(c, now) !== 'idle' && c.range === range
    current += 1
    await update($, chronicleAtom, (): Chronicle => (isStop ? IDLE : { state: 'loading', range, steps: [], startedAt: now }))
    if (!isStop) void load($, range, current)
  } catch (error) {
    await logOnce($, 'could not start the replay', error)
  }
}

async function writeGif($: EngineInterface, range: ChronicleRange): Promise<void> {
  try {
    const printed = await runTool($, 'gif', range)
    if (printed === undefined) return
    const { path } = JSON.parse(printed) as { path?: unknown }
    say($, typeof path === 'string' ? `Đã ghi GIF: ${path}` : 'Không xuất được GIF')
  } catch (error) {
    say($, 'Không xuất được GIF')
    await logOnce($, 'could not write the GIF', error)
  } finally {
    isExporting = false
  }
}

/** Writes the GIF of the range that plays, else of the month. Returns before it is written. */
export async function exportChronicle($: EngineInterface): Promise<void> {
  if (isExporting) return say($, 'Đang vẽ GIF, chờ một chút')
  isExporting = true
  try {
    const c = await read($, chronicleAtom)
    const range = phaseOf(c, await $.clock.now()) === 'idle' ? 'month' : c.range
    say($, 'Đang vẽ GIF…')
    void writeGif($, range)
  } catch (error) {
    isExporting = false
    await logOnce($, 'could not write the GIF', error)
  }
}

/** `/task-progress-chronicle [day|month|gif]`: the answer of the command. */
export async function runChronicle($: EngineInterface, args: string): Promise<string> {
  const word = args.trim() === '' ? 'day' : args.trim()
  if (word === 'gif') {
    await exportChronicle($)

    return 'Đang xuất GIF; đường dẫn sẽ hiện khi xong.'
  }
  if (word !== 'day' && word !== 'month') return CHRONICLE_USAGE
  await pressChronicle($, word)

  return (await read($, chronicleAtom)).state === 'idle' ? 'Đã dừng xem lại.' : 'Đang xem lại trong tranh của bảng tiến độ.'
}
