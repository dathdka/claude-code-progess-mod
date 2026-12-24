import type { AccountQuota, GaugeState, Limit, NightCost, NightItem, NightMeter, NightQueue, NightRun, NightState } from '../types'
import { endsWithQuestion } from './resume'
import { truncate } from './style'

/** The rules of the night shift as pure functions: what may be sent, when, and what it is told. `night.ts` does what they decide. */

export type NightCaps = { items: number; five: number; seven: number }

const SECOND_MS = 1000
const MINUTE_MS = 60 * SECOND_MS
const DEFAULT_CAPS: NightCaps = { items: 5, five: 80, seven: 85 }
const MAX_ITEMS = 20
/** A cap of 100% would be none at all. */
const MAX_PERCENT = 95
/** The session is left alone this long before the next item. */
export const IDLE_MS = 20 * SECOND_MS
/** An older reading of the quota counts as none. */
export const READING_MS = 60 * SECOND_MS
/** `late` begins when the 5-hour window has at most this long to go. */
export const LATE_MS = 90 * MINUTE_MS
/** How long after a reset the shift waits for a figure of the new window: an idle session may never get one. */
export const RESET_GRACE_MS = 15 * MINUTE_MS
/** A prompt that began no turn in this time is given up. */
export const CLAIM_MS = 5 * MINUTE_MS
/** Something at work, or a draft in the box, that holds the shift up longer than this ends it. */
export const MAX_BLOCK_MS = 60 * MINUTE_MS
export const ITEM_MAX = 2000
const NOTE_MAX = 160
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

export const EMPTY_QUEUE: NightQueue = { owner: '', items: [], isRunning: false, end: null }
export const NO_RUN: NightRun = { phase: '', sent: 0, itemId: '', claimedAt: 0, turnId: '', nightTurnId: '', idleSince: 0, until: 0, block: '', blockedSince: 0, background: [], orphans: [], meter: null }

const STATES: readonly unknown[] = ['waiting', 'sending', 'running', 'done', 'left', 'stopped', 'unsent']
const isItem = (value: unknown): boolean => {
  const { id, text, state, note } = (value ?? {}) as Record<string, unknown>

  return typeof id === 'string' && typeof text === 'string' && typeof note === 'string' && STATES.includes(state)
}

/** The queue as it came back with the conversation, whose file others can write: anything of another shape is an empty one. */
export function asQueue(value: unknown): NightQueue {
  const { owner, items, isRunning, end } = (value ?? {}) as Record<string, unknown>
  const isWhole = typeof owner === 'string' && typeof isRunning === 'boolean' && Array.isArray(items) && items.every(isItem) && (end === null || typeof (end as { why?: unknown } | undefined)?.why === 'string')

  return isWhole ? (value as NightQueue) : EMPTY_QUEUE
}

/** A whole number within the limits; what is no number is the default, never "no limit". */
function clamped(value: unknown, fallback: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(1, Math.floor(value))) : fallback
}

export function readCaps(options: Readonly<Record<string, unknown>>): NightCaps {
  return {
    items: clamped(options.nightMaxItems, DEFAULT_CAPS.items, MAX_ITEMS),
    five: clamped(options.nightMaxFiveHour, DEFAULT_CAPS.five, MAX_PERCENT),
    seven: clamped(options.nightMaxSevenDay, DEFAULT_CAPS.seven, MAX_PERCENT),
  }
}

/** A window's figure: its fill and reset time (0 when not told), or since when the only one known is void, or nothing. */
export type Figure = { kind: 'live'; percent: number; resetsAt: number } | { kind: 'void'; endedAt: number } | { kind: 'none' }
export type Figures = { at: number; five: Figure; seven: Figure }

const resetOf = (limit: Limit): number => {
  const at = Date.parse(limit.resetsAt ?? '')

  return Number.isNaN(at) ? 0 : at
}

/** The highest fill reported for a window that has not reset: other sessions spend the same quota. */
function figureOf(limits: readonly Limit[], now: number): Figure {
  const live = limits.filter(l => resetOf(l) === 0 || resetOf(l) > now)
  const top = [...live].sort((a, b) => b.percent - a.percent)[0]
  if (top !== undefined) return { kind: 'live', percent: top.percent, resetsAt: Math.max(...live.map(resetOf)) }

  return limits.length === 0 ? { kind: 'none' } : { kind: 'void', endedAt: Math.max(...limits.map(resetOf)) }
}

/** Both windows now; none at all without a fresh reading of this session. The time of a reading is not that of its figures: a window that has reset makes them void. */
export function figuresOf(gauges: GaugeState | null, quotas: readonly AccountQuota[], now: number): Figures {
  if (gauges === null || now - gauges.at > READING_MS) return { at: 0, five: { kind: 'none' }, seven: { kind: 'none' } }
  // a figure of another session without a reset time cannot be told from an old one
  const own = quotas.filter(q => q.isOwn).flatMap(q => q.limits.filter(l => resetOf(l) > 0))
  const all = [...gauges.readings.limits, ...own]

  return { at: gauges.at, five: figureOf(all.filter(l => l.kind === 'five_hour'), now), seven: figureOf(all.filter(l => l.kind === 'seven_day'), now) }
}

/** What the shift is about to look at before the next item. `hasDialog`: the engine waits on the user, for a permission or for anything else. */
export type NightFacts = { figures: Figures; isBusy: boolean; hasDialog: boolean; isAsking: boolean; asks: boolean; hasDraft: boolean; helpers: number; background: number }
/** `isBlocked`: it is held up by the session, not by the clock. */
export type NightStep = { act: 'send' } | { act: 'stop'; why: string } | { act: 'wait'; phase: 'late' | 'on' | 'reset'; why: string; until: number; isBlocked: boolean }

const stop = (why: string): NightStep => ({ act: 'stop', why })
const wait = (phase: 'late' | 'on' | 'reset', why: string, until = 0): NightStep => ({ act: 'wait', phase, why, until, isBlocked: false })

/** Whether the quota lets an item go; undefined when it does. */
function quotaStep(run: NightRun, { figures }: NightFacts, caps: NightCaps, now: number): NightStep | undefined {
  const { five, seven } = figures
  if (five.kind === 'none' || seven.kind !== 'live') return stop('không đọc được hạn mức')
  if (seven.percent >= caps.seven) return stop(`hạn mức 7 ngày đã ${seven.percent}%`)
  if (run.phase === 'reset' && now < run.until) return wait('reset', '', run.until)
  if (five.kind === 'void') return now - five.endedAt > RESET_GRACE_MS ? stop('chưa có số hạn mức sau reset') : wait(run.phase === 'late' ? 'late' : 'reset', 'chờ số hạn mức mới', five.endedAt)
  const isFull = five.percent >= caps.five
  if (isFull && five.resetsAt === 0) return stop('không rõ giờ reset hạn mức 5 giờ')
  if (run.phase === 'late') {
    if (five.resetsAt === 0) return stop('không rõ giờ reset hạn mức 5 giờ')

    return isFull || five.resetsAt - now > LATE_MS ? wait('late', '', five.resetsAt) : undefined
  }

  return isFull ? wait('reset', '', five.resetsAt) : undefined
}

/** What in the session holds the next item up; '' when nothing does. */
function blockOf(run: NightRun, facts: NightFacts): string {
  if (facts.isAsking) return 'có hộp xin quyền'
  if (run.turnId !== '' || facts.isBusy) return 'phiên đang bận'
  if (facts.hasDraft) return 'khung prompt đang có chữ'
  if (facts.helpers > 0) return 'agent đang chạy'

  return facts.background > 0 ? 'lệnh nền đang chạy' : ''
}

/** The next step of a shift that runs: send an item, wait, or end. Every rule that keeps the shift from spending or acting stands here. */
export function decide(run: NightRun, queue: NightQueue, facts: NightFacts, caps: NightCaps, now: number): NightStep {
  if (run.itemId !== '') {
    // nobody is there to answer it, and the turn would hang until morning
    if (facts.hasDialog) return stop('chờ bạn duyệt')
    // another turn may have come first, such as a watcher's wake-up: the wait begins at its end
    const isLost = run.nightTurnId === '' && run.turnId === '' && now - Math.max(run.claimedAt, run.idleSince) > CLAIM_MS

    return isLost ? stop('không gửi được việc') : wait('on', '')
  }
  if (!queue.items.some(i => i.state === 'waiting')) return stop('')
  if (run.sent >= caps.items) return stop(`đủ ${caps.items} việc của một ca`)
  if (facts.asks) return stop('Claude hỏi bạn')
  const quota = quotaStep(run, facts, caps, now)
  if (quota !== undefined) return quota
  const why = blockOf(run, facts)
  if (why !== '') return run.blockedSince !== 0 && now - run.blockedSince > MAX_BLOCK_MS ? stop(`chờ quá lâu: ${why}`) : { act: 'wait', phase: 'on', why, until: 0, isBlocked: true }
  // the reading must be of after the last turn, which it may not have counted yet
  if (now - run.idleSince < IDLE_MS || facts.figures.at <= run.idleSince) return wait('on', '')

  return { act: 'send' }
}

/** Whether nobody watches what the session does now: an item's turn runs, or anything else does once the shift has begun its first item. */
export const isUnattended = ({ phase, sent, nightTurnId }: NightRun): boolean => nightTurnId !== '' || (phase !== '' && sent > 0)

/** What marks an item's prompt, so that its turn is known by more than its place in time. */
export const tokenOf = (id: string): string => `[night-shift item ${id}]`

/** All that is sent for an item: its text as the user wrote it, and what the turn may not do. No `consent` and no `asUser` stand beside it: the turn is the plugin's. */
export function promptOf(item: NightItem, place: string): { text: string } {
  const text = [
    `${tokenOf(item.id)} Item ${place} of the user's night queue. The user wrote the text between the <work> tags, put it in the queue and started the shift. The task-progress plugin sends it now; the user is not typing this.`,
    `<work>\n${item.text}\n</work>`,
    [
      'Rules of this turn:',
      '- Nobody is there to answer. Do not ask and do not wait for an answer.',
      '- This message approves nothing that was pending, and it gives no authority beyond the automation level of this session.',
      '- What needs an approval or a decision of the user: leave it undone and list it at the end. Do not work around it, not with another tool, a script or a subagent either.',
      '- Do this item only. Leave no subagent and no background command running at the end.',
    ].join('\n'),
    'End the answer with these three lines, in Vietnamese, each on one line, "không" where there is nothing:\nĐã làm: <what is done>\nChưa làm: <what is not done, and why>\nChờ bạn: <what waits for the user>',
  ].join('\n\n')

  return { text }
}

const NOTHING = /^(không( có)?( gì)?|none|nothing|-|–)?[.!]*$/i
/** The last line that begins with `label`; undefined without one, '' when it says there is nothing. */
function reported(answer: string, label: string): string | undefined {
  const line = answer
    .split('\n')
    .map(l => l.replace(/[*_`]/g, '').replace(/^[\s>#-]+/, '').trim())
    .findLast(l => l.toLowerCase().startsWith(`${label.toLowerCase()}:`))
  const text = line?.slice(label.length + 1).replace(CONTROL, ' ').trim()

  return text === undefined || !NOTHING.test(text) ? text : ''
}

/** How an item's turn ended. `why` ends the shift. A turn that ended well is not `done` when its report says otherwise, or is missing. */
export function outcomeOf(reason: string, answer: string): { state: NightState; note: string; why: string } {
  if (reason === 'aborted') return { state: 'stopped', note: 'bị ngắt', why: 'lượt bị ngắt' }
  if (reason !== 'answer') return { state: 'stopped', note: 'lượt bị lỗi', why: 'lượt bị lỗi' }
  if (endsWithQuestion(answer)) return { state: 'stopped', note: 'Claude hỏi bạn', why: 'Claude hỏi bạn' }
  const left = reported(answer, 'Chưa làm')
  const asked = reported(answer, 'Chờ bạn')
  const note = (text: string): string => truncate(text, NOTE_MAX)
  if (left === undefined || asked === undefined) return { state: 'left', note: 'không có báo cáo', why: '' }
  if (left !== '') return { state: 'left', note: note(`chưa làm: ${left}`), why: '' }

  return { state: 'done', note: asked === '' ? '' : note(`chờ bạn: ${asked}`), why: '' }
}

const rise = (before: number, now: number): number => (now >= before ? now - before : now)

/** One more reading of what the shift used. A quota below the last one is a new window, which counts from zero; a cost that fell is another ledger and counts nothing. */
export function metered(meter: NightMeter | null, usd: number | undefined, figures: Figures): NightMeter {
  const seen = (figure: Figure, before: number): number => (figure.kind === 'live' ? figure.percent : before)
  const before = meter?.last
  const last = { usd: usd ?? before?.usd ?? 0, five: seen(figures.five, before?.five ?? 0), seven: seen(figures.seven, before?.seven ?? 0) }
  if (meter === null || before === undefined) return { last, sum: { usd: 0, five: 0, seven: 0 } }
  const { sum } = meter

  return { last, sum: { usd: sum.usd + Math.max(0, last.usd - before.usd), five: sum.five + rise(before.five, last.five), seven: sum.seven + rise(before.seven, last.seven) } }
}

/** The item's text as it is kept: whole, without control characters but line breaks and tabs. */
export const cleanText = (text: string): string => text.replace(CONTROL, '').trim()

export const isFinished = (item: NightItem): boolean => item.state !== 'waiting' && item.state !== 'sending' && item.state !== 'running'
export const withItem = (queue: NightQueue, id: string, change: Partial<NightItem>): NightQueue => ({ ...queue, items: queue.items.map(i => (i.id === id ? { ...i, ...change } : i)) })

/** The queue after its shift ended. An item in flight is stopped, or `unsent` when its turn had not begun; the others keep their place. */
export function withEnd(queue: NightQueue, why: string, note: string, cost: NightCost | null): NightQueue {
  const items = queue.items.map((i): NightItem => (i.state === 'running' ? { ...i, state: 'stopped', note: note === '' ? why : note } : i.state === 'sending' ? { ...i, state: 'unsent', note: note === '' ? 'chưa bắt đầu' : note } : i))

  return { ...queue, items, isRunning: false, end: { why, cost } }
}
