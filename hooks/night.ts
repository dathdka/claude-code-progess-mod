import { atom, read, update } from 'claude-code'
import type { EngineInterface, PromptOrigin } from 'claude-code'

import type { AccountQuota, Activity, Autonomy, GaugeState, NightQueue, NightRun, Resume } from '../types'
import { EMPTY_ACTIVITY, STALE_RUNNING_MS, agentCount } from './activity'
import { NO_AUTONOMY, PERSON_ORIGINS, withOrigin } from './autonomy'
import { EMPTY_QUEUE, ITEM_MAX, NO_RUN, asQueue, cleanText, decide, figuresOf, isFinished, isUnattended, metered, outcomeOf, promptOf, readCaps, tokenOf, withEnd, withItem } from './nightqueue'
import type { NightCaps, NightFacts, NightStep } from './nightqueue'
import { nightList } from './nightlines'
import { EMPTY_RESUME } from './share'
import { logOnce, readUsage } from './watch'

/**
 * The night shift: sends the items of a queue the user filled, one after another, while they are away. A timer alone sends, so no
 * item is ever the user's own turn; the automation level and its gate stay as they are.
 */
export const NIGHT_COMMAND = 'task-progress-night'
export const NIGHT_TICK_MS = 5000
const OWN_COMMANDS = 'task-progress'
const USAGE = `Dùng: /${NIGHT_COMMAND} add <việc> | list | drop <số> | clear | start | late | stop`
const NOT_YOURS = 'Chỉ lệnh do chính bạn gõ mới đổi được hàng đợi hoặc bắt đầu ca đêm.'
/** Prompts no person typed: they do not end a shift. Every other origin does, one that cannot be named too. */
const MACHINE_ORIGINS: readonly string[] = ['plugin', 'task-notification', 'scheduled-trigger', 'peer', 'peer-send-message', 'projects-relay', 'channel', 'coordinator', 'observer', 'observer-activity']
const AT_WORK: readonly string[] = ['pending', 'running', 'waiting']
const TASK_ENDED = /<task-id>([^<]+)<\/task-id>[\s\S]*<status>/

const activity = atom({ plugin: 'task-progress', key: 'activity' } as const, EMPTY_ACTIVITY as Activity)
const autonomy = atom({ plugin: 'task-progress', key: 'autonomy' } as const, NO_AUTONOMY as Autonomy)
const gauges = atom({ plugin: 'task-progress', key: 'gauges' } as const, null as GaugeState | null)
const quotas = atom({ plugin: 'task-progress', key: 'quotas' } as const, [] as AccountQuota[])
const resumeAtom = atom({ plugin: 'task-progress', key: 'resume' } as const, EMPTY_RESUME as Resume)
const queueAtom = atom({ plugin: 'task-progress', key: 'night' } as const, EMPTY_QUEUE as NightQueue)
/** Without `lasts` on purpose: a restarted, resumed or forked session has no shift that may run. */
const runAtom = atom({ plugin: 'task-progress', key: 'nightRun' } as const, NO_RUN as NightRun)

let caps: NightCaps = readCaps({})
let isTicking = false
/** Counts what ends a shift the moment it is heard, so that a tick already under way sends nothing after it. */
let halts = 0
/** Ends being written now: the run stops a moment before the queue says so, which must not look like a lost process. */
let ending = 0

export function configureNight(options: Readonly<Record<string, unknown>>): void {
  caps = readCaps(options)
  isTicking = false
  ending = 0
}

const isOwnerless = (queue: NightQueue): boolean => queue.items.length === 0 && queue.end === null

/** This session's queue; that of another one, which a fork brings along, reads as empty. */
export async function ownQueue($: EngineInterface): Promise<NightQueue> {
  const queue = asQueue(await read($, queueAtom))

  return isOwnerless(queue) || queue.owner === (await $.session.id()) ? queue : EMPTY_QUEUE
}

async function saveQueue($: EngineInterface, change: (queue: NightQueue) => NightQueue): Promise<void> {
  await update($, queueAtom, queue => change(asQueue(queue)), { lasts: 'transcript' })
}

async function tell($: EngineInterface, text: string): Promise<void> {
  try {
    await $.ui.toast(text)
  } catch {
    // a toast is a side effect: it must never throw into the session
  }
}

/** The run is over; an item that was sent and has not begun is remembered, as its turn may still come. Returns the run as it was. */
async function closeRun($: EngineInterface): Promise<NightRun> {
  let before: NightRun = NO_RUN
  await update($, runAtom, run => {
    before = run
    const unsent = run.itemId !== '' && run.nightTurnId === '' ? [run.itemId] : []

    return run.phase === '' ? run : { ...run, phase: '' as const, itemId: '', block: '', orphans: [...run.orphans, ...unsent] }
  })

  return before
}

/** Ends the shift. `note` stands at the item in flight in place of the reason. */
async function endShift($: EngineInterface, why: string, note = ''): Promise<void> {
  halts += 1
  ending += 1
  try {
    const before = await closeRun($)
    if (before.phase === '') return
    await saveQueue($, queue => withEnd(queue, why, note, before.meter?.sum ?? null))
  } finally {
    ending -= 1
  }
  await tell($, why === '' ? 'Ca đêm đã xong' : `Ca đêm dừng: ${why}`)
}

/** One more reading of what the shift used. The last one is taken a tick after its end, or after the end of the turn it left running. */
async function measure($: EngineInterface): Promise<void> {
  const { phase, nightTurnId, meter } = await read($, runAtom)
  if (meter === null) return
  const figures = figuresOf(await read($, gauges), await read($, quotas), await $.clock.now())
  const next = metered(meter, (await readUsage($))?.usd, figures)
  if (phase !== '' || nightTurnId !== '') {
    if (JSON.stringify(next) !== JSON.stringify(meter)) await update($, runAtom, run => (run.meter === null ? run : { ...run, meter: next }))

    return
  }
  await update($, runAtom, run => ({ ...run, meter: null }))
  await saveQueue($, queue => (queue.end === null ? queue : { ...queue, end: { ...queue.end, cost: next.sum } }))
}

/** What the next step depends on. A read that fails rejects, and nothing is sent. */
async function factsOf($: EngineInterface, run: NightRun, now: number): Promise<NightFacts> {
  const { isAsking, asks } = await read($, resumeAtom)
  const work = await read($, activity)
  const agents = (await $.agent.list()).filter(a => AT_WORK.includes(a.status))
  const calls = work.running.filter(c => now - c.startedAt <= STALE_RUNNING_MS)
  const status = (await $.session.info()).state?.status
  const draft = (await $.prompt.read()).text

  return {
    figures: figuresOf(await read($, gauges), await read($, quotas), now),
    isBusy: status !== 'idle',
    hasDialog: status === 'waiting',
    isAsking,
    asks,
    hasDraft: draft.trim() !== '',
    helpers: Math.max(agents.length, agentCount(work, now)) + calls.length,
    background: run.background.length,
  }
}

/** Takes the first waiting item for sending, before it is sent: whatever happens after this, it is never taken again. */
async function claim($: EngineInterface, now: number, seenHalts: number): Promise<{ id: string; prompt: { text: string } } | undefined> {
  const queue = await ownQueue($)
  const item = queue.items.find(i => i.state === 'waiting')
  if (item === undefined || halts !== seenHalts) return undefined
  const usd = (await readUsage($))?.usd
  const figures = figuresOf(await read($, gauges), await read($, quotas), now)
  let isMine = false
  await update($, runAtom, (run): NightRun => {
    isMine = run.phase !== '' && run.itemId === ''

    return isMine ? { ...run, phase: 'on', itemId: item.id, claimedAt: now, sent: run.sent + 1, block: '', blockedSince: 0, meter: run.meter ?? metered(null, usd, figures) } : run
  })
  if (!isMine) return undefined
  let isTaken = false
  await saveQueue($, q => {
    isTaken = q.items.some(i => i.id === item.id && i.state === 'waiting')

    return isTaken ? withItem(q, item.id, { state: 'sending' }) : q
  })
  if (!isTaken) {
    await update($, runAtom, run => ({ ...run, itemId: '', sent: run.sent - 1 }))

    return undefined
  }

  return { id: item.id, prompt: promptOf(item, `${queue.items.findIndex(i => i.id === item.id) + 1} of ${queue.items.length}`) }
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** Sends a claimed item once. It carries no `consent` and is not `asUser`: the turn is the plugin's, and approves nothing. */
async function send($: EngineInterface, id: string, prompt: { text: string }): Promise<void> {
  const sent = await $.prompt.submit(prompt).catch((error: unknown) => ({ drop: reasonOf(error) }))
  if (sent.drop === undefined) return
  const { phase, itemId, nightTurnId } = await read($, runAtom)
  if (phase !== '' && itemId === id && nightTurnId === '') await endShift($, 'không gửi được việc', `chưa bắt đầu: ${sent.drop}`)
}

/** Holds the turn of an item to what the plugin may do, also when a prompt of the user's was the last one heard. */
async function markPluginTurn($: EngineInterface): Promise<void> {
  await update($, autonomy, a => withOrigin(a, 'plugin'))
}

async function sendNext($: EngineInterface, now: number, seenHalts: number): Promise<void> {
  const item = await claim($, now, seenHalts)
  if (item === undefined) return
  await markPluginTurn($)
  const run = await read($, runAtom)
  if (halts !== seenHalts || run.phase === '' || run.itemId !== item.id) {
    await saveQueue($, q => withItem(q, item.id, { state: 'unsent', note: 'chưa bắt đầu' }))

    return endShift($, 'dừng trước khi gửi')
  }
  // not awaited: it resolves once the turn starts
  void send($, item.id, item.prompt).catch((error: unknown) => logOnce($, 'could not end the night shift', error))
}

async function hold($: EngineInterface, step: Extract<NightStep, { act: 'wait' }>, now: number): Promise<void> {
  await update($, runAtom, run => {
    const blockedSince = step.isBlocked ? run.blockedSince || now : 0
    const isSame = run.phase === step.phase && run.block === step.why && run.until === step.until && run.blockedSince === blockedSince

    return run.phase === '' || isSame ? run : { ...run, phase: step.phase, block: step.why, until: step.until, blockedSince }
  })
}

async function work($: EngineInterface): Promise<void> {
  const seenHalts = halts
  await measure($)
  // the queue first: a shift that begins between the two reads has its run before its queue says so
  const { isRunning } = asQueue(await read($, queueAtom))
  const run = await read($, runAtom)
  if (run.phase === '') {
    // the process that ran it is gone: it is not taken up again
    if (isRunning && ending === 0) await saveQueue($, q => (q.isRunning ? withEnd(q, 'phiên đã khởi động lại', '', null) : q))

    return
  }
  const queue = await ownQueue($)
  const now = await $.clock.now()
  const step = decide(run, queue, await factsOf($, run, now), caps, now)
  if (halts !== seenHalts) return
  if (step.act === 'send') return sendNext($, now, seenHalts)

  return step.act === 'stop' ? endShift($, step.why) : hold($, step, now)
}

/** One look at the shift; it sends at most one item. A look still under way is not doubled. */
export async function tickNight($: EngineInterface): Promise<void> {
  if (isTicking) return
  isTicking = true
  try {
    await work($)
  } catch (error) {
    await logOnce($, 'could not go on with the night shift', error)
  } finally {
    isTicking = false
  }
}

async function begin($: EngineInterface, phase: 'late' | 'on'): Promise<string> {
  const now = await $.clock.now()
  const queue = await ownQueue($)
  const run = await read($, runAtom)
  if (run.phase !== '') return 'Ca đêm đang chạy rồi.'
  if (!queue.items.some(i => i.state === 'waiting')) return `Hàng đợi trống. ${USAGE}`
  const { isAsking, asks } = await read($, resumeAtom)
  if (isAsking || asks) return 'Chưa bắt đầu: Claude đang hỏi bạn. Trả lời trước, rồi bắt đầu lại.'
  const { five, seven } = figuresOf(await read($, gauges), await read($, quotas), now)
  if (five.kind !== 'live' || seven.kind !== 'live') return 'Chưa bắt đầu: chưa có số hạn mức mới. Gửi Claude một câu để có số, rồi bắt đầu lại.'
  if (seven.percent >= caps.seven) return `Chưa bắt đầu: hạn mức 7 ngày đã ${seven.percent}%, trần là ${caps.seven}%.`
  let isMine = false
  await update($, runAtom, (r): NightRun => {
    // a second press must not wipe a run that has already sent an item
    isMine = r.phase === ''

    return isMine ? { ...NO_RUN, phase, turnId: r.turnId, nightTurnId: r.nightTurnId, idleSince: r.idleSince || now, background: r.background, orphans: r.orphans } : r
  })
  if (!isMine) return 'Ca đêm đang chạy rồi.'
  await saveQueue($, q => ({ ...q, items: q.items.filter(i => !isFinished(i)), isRunning: true, end: null }))

  return phase === 'late' ? 'Ca đêm sẽ chạy khi cửa sổ 5 giờ còn dưới 90 phút.' : `Ca đêm bắt đầu, tối đa ${caps.items} việc. Gõ câu mới hoặc Esc để dừng.`
}

async function add($: EngineInterface, raw: string): Promise<string> {
  const text = cleanText(raw)
  if (text === '') return USAGE
  if (text.length > ITEM_MAX) return `Việc dài quá ${ITEM_MAX} ký tự: ghi vào file rồi thêm đường dẫn.`
  const owner = await $.session.id()
  const id = Math.random().toString(36).slice(2, 10)
  const { phase } = await read($, runAtom)
  let place = 0
  await saveQueue($, stored => {
    const queue = stored.owner === owner ? stored : EMPTY_QUEUE
    // the items a running shift has finished count towards its cap
    const kept = phase === '' ? queue.items.filter(i => !isFinished(i)).length : queue.items.length
    place = kept >= caps.items ? 0 : queue.items.length + 1

    return place === 0 ? stored : { ...queue, owner, items: [...queue.items, { id, text, state: 'waiting', note: '' }] }
  })

  return place === 0 ? `Hàng đợi đã đủ ${caps.items} việc (nightMaxItems).` : `Đã thêm việc ${place}. Chưa chạy: /${NIGHT_COMMAND} start hoặc late.`
}

/** `drop <n>` takes the item with that number in the list, unless it is in flight. */
async function drop($: EngineInterface, args: string): Promise<string> {
  const item = (await ownQueue($)).items[Number(args.trim()) - 1]
  if (item === undefined) return USAGE
  let isDropped = false
  await saveQueue($, q => {
    const now = q.items.find(i => i.id === item.id)
    isDropped = now !== undefined && (now.state === 'waiting' || isFinished(now))

    return isDropped ? { ...q, items: q.items.filter(i => i.id !== item.id) } : q
  })

  return isDropped ? 'Đã bỏ khỏi hàng đợi.' : `Việc này đang chạy. Dừng ca trước: /${NIGHT_COMMAND} stop`
}

async function clear($: EngineInterface): Promise<string> {
  if ((await read($, runAtom)).phase !== '') return `Ca đêm đang chạy. Dừng trước: /${NIGHT_COMMAND} stop`
  await saveQueue($, () => EMPTY_QUEUE)

  return 'Đã xóa hàng đợi.'
}

async function stopShift($: EngineInterface): Promise<string> {
  halts += 1
  const run = await read($, runAtom)
  if (run.phase === '') return 'Không có ca đêm nào đang chạy.'
  await endShift($, 'bạn dừng')

  return run.nightTurnId === '' ? 'Đã dừng ca đêm.' : 'Đã dừng ca đêm. Lượt đang chạy vẫn chạy nốt, Esc để ngắt.'
}

/** The command. Only the person's own typing changes the queue or starts a shift; anybody may list it or stop it. */
export async function runNight($: EngineInterface, args: string, origin: PromptOrigin | undefined): Promise<string> {
  const [, verb = '', rest = ''] = /^\s*(\S*)\s*([\s\S]*)$/.exec(args) ?? []
  if (verb === '' || verb === 'list') return nightList(await ownQueue($), USAGE)
  if (verb === 'stop') return stopShift($)
  if (!PERSON_ORIGINS.includes(origin?.kind ?? '')) return NOT_YOURS
  if (verb === 'add') return add($, rest)
  if (verb === 'drop') return drop($, rest)
  if (verb === 'clear') return clear($)

  return verb === 'start' || verb === 'late' ? begin($, verb === 'late' ? 'late' : 'on') : USAGE
}

/** A press on a button of the pane, which only the person can make. */
export async function pressNight($: EngineInterface, act: 'start' | 'late' | 'stop'): Promise<void> {
  try {
    await tell($, act === 'stop' ? await stopShift($) : await begin($, act === 'late' ? 'late' : 'on'))
  } catch (error) {
    await logOnce($, 'could not change the night shift', error)
  }
}

type Prompt = { text: string; command?: { name: string }; isMeta?: true; origin?: PromptOrigin }

/** A person's prompt ends the shift; once it has ended, the next one takes its card away. */
async function notePerson($: EngineInterface, isCommand: boolean): Promise<void> {
  if ((await read($, runAtom)).phase !== '') return endShift($, 'bạn nhập câu mới')
  const queue = asQueue(await read($, queueAtom))
  if (!isCommand && queue.end !== null) await saveQueue($, q => ({ ...q, items: q.items.filter(i => !isFinished(i)), end: null }))
}

/**
 * A prompt enters. `refusal` = why it must not: an item of a shift that has ended meanwhile. `origin` = whose turn it leaves running:
 * what the user types over an item's turn does not make that turn theirs, so its commands are still asked about.
 */
export async function noteNightPrompt($: EngineInterface, e: Prompt): Promise<{ refusal: string | undefined; origin: string }> {
  const kind = e.origin?.kind ?? ''
  const isPerson = !MACHINE_ORIGINS.includes(kind) && e.isMeta !== true && e.command?.name.startsWith(OWN_COMMANDS) !== true
  if (isPerson) halts += 1
  try {
    if (isPerson) await notePerson($, e.command !== undefined)
    if (kind === 'task-notification') await noteTaskEnd($, e.text)
    const { nightTurnId, orphans } = await read($, runAtom)
    const isLate = kind === 'plugin' && orphans.some(id => e.text.includes(tokenOf(id)))

    return { refusal: isLate ? 'ca đêm đã dừng' : undefined, origin: nightTurnId !== '' ? 'plugin' : kind }
  } catch (error) {
    await logOnce($, 'could not follow a prompt for the night shift', error)

    return { refusal: undefined, origin: kind }
  }
}

/** A turn of the main conversation begins. The item's own is known by its token; one that comes after its shift ended is cancelled. */
export async function noteNightTurn($: EngineInterface, turn: { text: string; turnId: string }): Promise<void> {
  try {
    let isItem = false
    let isOrphan = false
    await update($, runAtom, run => {
      isItem = run.itemId !== '' && run.nightTurnId === '' && turn.text.includes(tokenOf(run.itemId))
      isOrphan = run.orphans.some(id => turn.text.includes(tokenOf(id)))

      return { ...run, turnId: turn.turnId, nightTurnId: isItem || isOrphan ? turn.turnId : '' }
    })
    if (!isItem && !isOrphan) return
    await markPluginTurn($)
    if (isOrphan) return await $.turn.abort({ turnId: turn.turnId })
    const { itemId } = await read($, runAtom)
    await saveQueue($, q => (q.items.some(i => i.id === itemId && i.state === 'sending') ? withItem(q, itemId, { state: 'running' }) : q))
  } catch (error) {
    await logOnce($, 'could not follow a turn for the night shift', error)
  }
}

/** A turn of the main conversation ended: the item in flight gets its outcome when it was its turn, and any bad end, or a question, ends the shift. */
export async function noteNightEnd($: EngineInterface, turn: { turnId: string; reason: string; answer: string }): Promise<void> {
  try {
    const now = await $.clock.now()
    let before: NightRun = NO_RUN
    const outcome = outcomeOf(turn.reason, turn.answer)
    if (outcome.why !== '') halts += 1
    await update($, runAtom, run => {
      before = run
      const isItem = run.nightTurnId !== '' && run.nightTurnId === turn.turnId

      return { ...run, turnId: '', nightTurnId: '', idleSince: now, itemId: isItem ? '' : run.itemId }
    })
    if (before.phase === '') return
    if (before.itemId !== '' && before.nightTurnId !== '' && before.nightTurnId === turn.turnId) await saveQueue($, q => withItem(q, before.itemId, { state: outcome.state, note: outcome.note }))
    if (outcome.why !== '') await endShift($, outcome.why)
  } catch (error) {
    await logOnce($, 'could not end a turn for the night shift', error)
  }
}

/** Esc, or a Stop from elsewhere. */
export async function noteNightStop($: EngineInterface): Promise<void> {
  halts += 1
  try {
    await endShift($, 'bị dừng bằng Esc', 'bị ngắt')
  } catch (error) {
    await logOnce($, 'could not stop the night shift', error)
  }
}

/** The conversation is about to change under the shift. */
export async function noteNightLoad($: EngineInterface): Promise<void> {
  halts += 1
  try {
    await endShift($, 'cuộc trò chuyện đã đổi')
  } catch (error) {
    await logOnce($, 'could not stop the night shift before a load', error)
  }
}

/** A permission dialog opens: nobody is there to answer it. Before the first item the user still is. */
export async function noteNightAsk($: EngineInterface): Promise<void> {
  try {
    const { phase, sent } = await read($, runAtom)
    if (phase !== '' && sent > 0) await endShift($, 'chờ bạn duyệt', 'chờ bạn duyệt')
  } catch (error) {
    await logOnce($, 'could not stop the night shift at a dialog', error)
  }
}

/** A shell command went to the background: the next item waits until its notification comes. */
export async function noteBackground($: EngineInterface, result: unknown): Promise<void> {
  try {
    const id = (result as { backgroundTaskId?: unknown } | null | undefined)?.backgroundTaskId
    if (typeof id === 'string') await update($, runAtom, run => ({ ...run, background: [...run.background, id] }))
  } catch (error) {
    await logOnce($, 'could not note a background command', error)
  }
}

async function noteTaskEnd($: EngineInterface, text: string): Promise<void> {
  const id = TASK_ENDED.exec(text)?.[1]
  if (id !== undefined && (await read($, runAtom)).background.includes(id)) await update($, runAtom, run => ({ ...run, background: run.background.filter(b => b !== id) }))
}

/** The conversation ends: its shift with it. The queue stays with the conversation, but not in the new one a /clear begins. */
export async function resetNight($: EngineInterface, reason: string): Promise<void> {
  halts += 1
  try {
    await endShift($, 'phiên đã đóng')
    await update($, runAtom, () => NO_RUN)
    if (reason === 'clear') await saveQueue($, () => EMPTY_QUEUE)
  } catch (error) {
    await logOnce($, 'could not close the night shift', error)
  }
}

/** Whether the session acts now with nobody there to answer (see `isUnattended`). For gates, which deny then instead of asking. */
export async function isNightTurn($: EngineInterface): Promise<boolean> {
  return isUnattended(await read($, runAtom))
}
