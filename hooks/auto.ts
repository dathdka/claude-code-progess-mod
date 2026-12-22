import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Autonomy, Level, Watch } from '../types'
import { NO_AUTONOMY, isRaise, levelNote, raisePrompt, withLevel, withOrigin } from './autonomy'
import { addWatches, afterPoll, matchesWatch, parseDetected, startedNote, wakeText } from './follow'
import type { WatchEvent } from './follow'
import { keepThreads } from './flowstate'
import { gateReason, readGateRules } from './gate'
import type { GateRules } from './gate'
import { logOnce } from './watch'

const autonomy = atom({ plugin: 'task-progress', key: 'autonomy' } as const, NO_AUTONOMY as Autonomy)
/** Kept with the transcript, unlike the level: a resumed conversation still holds the text of a raised one, which then has to be called void. */
const WAS_RAISED = { plugin: 'task-progress', key: 'wasRaised' } as const
const wasRaised = atom(WAS_RAISED, false as boolean)
const watches = atom({ plugin: 'task-progress', key: 'watches' } as const, [] as Watch[])

/** What the press on a level button is recorded as. */
const CONSENT = 'Chọn mức tự động trong pane task-progress'
const DETECT_TIMEOUT_MS = 5000
const POLL_TIMEOUT_MS = 60_000

let rules: GateRules = readGateRules({})
let watchPattern: RegExp | undefined
let watchCommand = ''
let isPollingWatches = false

export function configureAuto(options: Readonly<Record<string, unknown>>): void {
  rules = readGateRules(options)
  watchPattern = undefined
  watchCommand = typeof options.watchCommand === 'string' ? options.watchCommand.trim() : ''
  isPollingWatches = false
  if (typeof options.watchPattern !== 'string' || options.watchPattern === '' || watchCommand === '') return
  try {
    watchPattern = new RegExp(options.watchPattern)
  } catch {
    rules = { ...rules, problem: [rules.problem, 'watchPattern is not a regular expression'].filter(p => p !== '').join('; ') }
  }
}

/** The option that could not be read, '' when all are fine. */
export const autoProblem = (): string => rules.problem

/** A level button was pressed: a raise is told to Claude at once, as a turn of the user's; a lower one holds from this moment. */
export async function setLevel($: EngineInterface, level: Level): Promise<void> {
  const from = (await read($, autonomy)).level
  if (from === level) return
  if (level !== 'ask' && rules.problem !== '') {
    $.ui.toast(`Chưa đổi được mức tự động: ${rules.problem}`)

    return
  }
  await update($, autonomy, a => withLevel(a, level))
  if (level !== 'ask') await $.state.set(WAS_RAISED, true, { lasts: 'transcript' })
  if (!isRaise(from, level)) return
  const text = raisePrompt(await read($, autonomy), rules.targets)
  // not awaited: it resolves once the turn starts, which may be after the running one
  void $.prompt.submit({ text, consent: CONSENT }).catch(() => $.ui.toast('Mức mới có hiệu lực từ câu tiếp theo của bạn'))
}

/** A prompt enters: whose turn it starts is remembered, and the level goes beside it. */
export async function noteForPrompt($: EngineInterface, origin: string): Promise<string | undefined> {
  await update($, autonomy, a => withOrigin(a, origin))

  const state = await read($, autonomy)

  return levelNote({ ...state, isRaised: state.isRaised || (await read($, wasRaised)) }, rules.targets)
}

/** Why this shell command needs the user's click; undefined leaves the engine's verdict. */
export async function whyAsk($: EngineInterface, input: unknown): Promise<string | undefined> {
  const command = (input as { command?: unknown } | null)?.command

  return typeof command === 'string' ? gateReason(command, await read($, autonomy), rules) : undefined
}

/** The conversation ends: the next one starts at the asking level and watches nothing. */
export async function resetAuto($: EngineInterface): Promise<void> {
  await update($, autonomy, () => NO_AUTONOMY)
  await update($, watches, () => [])
}

async function scriptPath($: EngineInterface): Promise<string> {
  return watchCommand.startsWith('~/') ? `${(await $.env.get('HOME')) ?? ''}${watchCommand.slice(1)}` : watchCommand
}

/** A shell command that ran: what it opened or posted goes under watch. Returns the note for the model, undefined when there is nothing. */
export async function detectWatches($: EngineInterface, input: unknown, result: unknown): Promise<string | undefined> {
  const command = (input as { command?: unknown }).command
  const output = (result as { stdout?: unknown } | null)?.stdout
  if (typeof command !== 'string' || typeof output !== 'string' || !matchesWatch(command, watchPattern)) return undefined
  try {
    const ran = await $.process.run([await scriptPath($), '--detect'], { stdin: JSON.stringify({ command, output }), timeoutMs: DETECT_TIMEOUT_MS })
    const found = ran.exitCode === 0 ? parseDetected(ran.stdout) : []
    if (found.length === 0) return undefined
    const now = await $.clock.now()
    await update($, watches, list => addWatches(list, found, now))
    // not awaited: the tool's result must not wait for the board
    void keepThreads($, found)

    return startedNote(found)
  } catch (error) {
    await logOnce($, 'could not look for something to watch', error)

    return undefined
  }
}

type News = { watch: Watch; label: string; event: WatchEvent }

/** One look at a watch; a script that cannot run counts as a failed poll. */
async function lookAt($: EngineInterface, watch: Watch): Promise<News[]> {
  const ran = await $.process
    .run([await scriptPath($), ...watch.args, '--once'], { timeoutMs: POLL_TIMEOUT_MS })
    .catch((error: unknown) => ({ exitCode: 1, stdout: '', stderr: String(error) }))
  const seen = afterPoll(watch, ran, await $.clock.now())
  // an entry that left the list during the poll (a new conversation) raises nothing
  const isListed = (await read($, watches)).some(w => w.key === watch.key && w.since === watch.since)
  if (!isListed) return []
  await update($, watches, list => list.flatMap(w => (w.key !== watch.key ? [w] : seen.watch === undefined ? [] : [seen.watch])))
  if (seen.watch !== undefined && seen.watch.note !== '') $.ui.toast(`Ngừng theo dõi ${watch.label}: ${seen.watch.note}`)

  return seen.events.map(event => ({ watch, label: watch.label, event }))
}

/** Wakes the session with the news; when the prompt does not enter, the watches go back on the list and the next look tells it again. */
async function wake($: EngineInterface, seen: readonly News[]): Promise<void> {
  const sent = await $.prompt.submit({ text: wakeText(seen) }).catch((error: unknown) => ({ drop: String(error) }))
  if (sent.drop === undefined) return
  const back = seen.map(s => s.watch).filter((w, i, all) => all.findIndex(o => o.key === w.key) === i)
  await update($, watches, list => [...list, ...back.filter(w => !list.some(o => o.key === w.key))])
  $.ui.toast(`Có tin mới nhưng chưa báo được cho Claude: ${back.map(w => w.label).join(', ')}`)
}

/** Every open watch is looked at, one after another; what was seen wakes the session once. */
export async function pollWatches($: EngineInterface): Promise<void> {
  if (isPollingWatches) return
  isPollingWatches = true
  try {
    const seen: News[] = []
    for (const watch of (await read($, watches)).filter(w => w.note === '')) seen.push(...(await lookAt($, watch)))
    // not awaited: it resolves once the turn starts, which may be after the running one
    if (seen.length > 0) void wake($, seen).catch((error: unknown) => logOnce($, 'could not wake the session', error))
  } catch (error) {
    await logOnce($, 'could not look at the watches', error)
  } finally {
    isPollingWatches = false
  }
}
