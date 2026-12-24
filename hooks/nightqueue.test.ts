import { expect, test } from 'claude-code/testing'

import type { GaugeState, Limit, NightItem, NightQueue, NightRun, NightState } from '../types'
import { CLAIM_MS, EMPTY_QUEUE, IDLE_MS, LATE_MS, MAX_BLOCK_MS, NO_RUN, READING_MS, RESET_GRACE_MS, decide, figuresOf, isUnattended, metered, outcomeOf, promptOf, readCaps, withEnd } from './nightqueue'
import type { NightFacts } from './nightqueue'

const NOW = 1_700_000_000_000
const MIN = 60_000
const HOUR = 60 * MIN
const CAPS = { items: 3, five: 80, seven: 85 }
const iso = (at: number): string => new Date(at).toISOString()
const limit = (kind: Limit['kind'], percent: number, resetsAt: number | undefined): Limit => ({ kind, percent, resetsAt: resetsAt === undefined ? undefined : iso(resetsAt) })
const gauges = (five: Limit | undefined, seven: Limit | undefined = limit('seven_day', 10, NOW + 48 * HOUR), at = NOW): GaugeState => ({ at, readings: { context: 1, limits: [five, seven].filter(l => l !== undefined) } })
const FIVE = limit('five_hour', 20, NOW + 3 * HOUR)
const item = (id: string, state: NightState = 'waiting', note = ''): NightItem => ({ id, text: `do ${id}`, state, note })
const QUEUE: NightQueue = { ...EMPTY_QUEUE, owner: 'self', isRunning: true, items: [item('a'), item('b')] }
const RUN: NightRun = { ...NO_RUN, phase: 'on', idleSince: NOW - IDLE_MS }
const facts = (change: Partial<NightFacts> = {}, state = gauges(FIVE)): NightFacts => ({ figures: figuresOf(state, [], NOW), isBusy: false, hasDialog: false, isAsking: false, asks: false, hasDraft: false, helpers: 0, background: 0, ...change })
const step = (change: { run?: Partial<NightRun>; queue?: NightQueue; facts?: NightFacts } = {}, now = NOW) => decide({ ...RUN, ...change.run }, change.queue ?? QUEUE, change.facts ?? facts(), CAPS, now)

test('an idle session with room in both windows gets the next item', () => {
  expect(step()).toEqual({ act: 'send' })
})

test('whatever is at work, asks or is being typed holds the next item up, and ends the shift when it lasts', () => {
  const held: Array<Partial<NightFacts>> = [{ isBusy: true }, { isAsking: true }, { hasDraft: true }, { helpers: 1 }, { background: 1 }]
  for (const change of held) {
    expect(step({ facts: facts(change) })).toMatchObject({ act: 'wait', phase: 'on', isBlocked: true })
    expect(step({ facts: facts(change), run: { blockedSince: NOW - MAX_BLOCK_MS - 1 } }).act).toBe('stop')
  }
  expect(step({ run: { turnId: 't1' } })).toMatchObject({ act: 'wait', isBlocked: true })
})

test('it waits until the session was idle for 20 seconds and a reading came after the last turn', () => {
  expect(step({ run: { idleSince: NOW - IDLE_MS + 1 } }).act).toBe('wait')
  expect(step({ facts: facts({}, gauges(FIVE, undefined, NOW - IDLE_MS)) }).act).toBe('wait')
})

test('a question, the end of the queue and the cap on items end the shift', () => {
  expect(step({ facts: facts({ asks: true }) })).toEqual({ act: 'stop', why: 'Claude hỏi bạn' })
  expect(step({ queue: { ...QUEUE, items: [item('a', 'done')] } })).toEqual({ act: 'stop', why: '' })
  expect(step({ run: { sent: 2 } }).act).toBe('send')
  expect(step({ run: { sent: 3 } }).act).toBe('stop')
})

test('an item in flight is waited for, and given up when its turn never began; nothing else is sent meanwhile', () => {
  const lost = NOW - CLAIM_MS
  expect(step({ run: { itemId: 'x', turnId: 't', nightTurnId: 't' }, facts: facts({ hasDialog: true }) })).toEqual({ act: 'stop', why: 'chờ bạn duyệt' })
  expect(step({ run: { itemId: 'x', claimedAt: lost, idleSince: 1 } }).act).toBe('wait')
  expect(step({ run: { itemId: 'x', claimedAt: lost - 1, idleSince: 1 } }).act).toBe('stop')
  // a turn that came first ended just now: the item's own may still begin
  expect(step({ run: { itemId: 'x', claimedAt: lost - 1, idleSince: NOW } }).act).toBe('wait')
  expect(step({ run: { itemId: 'x', claimedAt: NOW - 9 * HOUR, turnId: 't', nightTurnId: 't' } }).act).toBe('wait')
})

test('without a fresh reading of both windows it stops and says why', () => {
  const unread = [null, gauges(undefined), gauges(FIVE, undefined, NOW - READING_MS - 1), { ...gauges(FIVE), readings: { context: 1, limits: [FIVE] } }]
  for (const state of unread) expect(step({ facts: { ...facts(), figures: figuresOf(state, [], NOW) } })).toEqual({ act: 'stop', why: 'không đọc được hạn mức' })
})

test('the 7-day cap stops the shift, the 5-hour cap waits for the reset', () => {
  expect(step({ facts: facts({}, gauges(FIVE, limit('seven_day', 84, NOW + HOUR))) }).act).toBe('send')
  expect(step({ facts: facts({}, gauges(FIVE, limit('seven_day', 85, NOW + HOUR))) }).act).toBe('stop')
  expect(step({ facts: facts({}, gauges(limit('five_hour', 79, NOW + HOUR))) }).act).toBe('send')
  expect(step({ facts: facts({}, gauges(limit('five_hour', 80, NOW + HOUR))) })).toMatchObject({ act: 'wait', phase: 'reset', until: NOW + HOUR })
  expect(step({ facts: facts({}, gauges(limit('five_hour', 80, undefined))) }).act).toBe('stop')
})

test('after the reset it goes on only with a figure of the new window, and gives up when none comes', () => {
  const run = { phase: 'reset' as const, until: NOW }
  const after = (now: number, five: Limit) => step({ run: { ...run, idleSince: 1 }, facts: { ...facts(), figures: figuresOf(gauges(five, limit('seven_day', 10, NOW + 48 * HOUR), now), [], now) } }, now)
  const old = limit('five_hour', 80, NOW)
  // the engine still tells the figure of the last response, whatever it is
  expect(after(NOW + MIN, old)).toMatchObject({ act: 'wait', phase: 'reset' })
  expect(after(NOW + MIN, limit('five_hour', 5, NOW))).toMatchObject({ act: 'wait', phase: 'reset' })
  expect(after(NOW + RESET_GRACE_MS + 1, old).act).toBe('stop')
  expect(after(NOW + MIN, limit('five_hour', 3, NOW + 5 * HOUR)).act).toBe('send')
  expect(after(NOW + MIN, limit('five_hour', 90, NOW + 5 * HOUR))).toMatchObject({ act: 'wait', phase: 'reset', until: NOW + 5 * HOUR })
  // before the reset a lower figure is not yet the new window's
  expect(step({ run: { phase: 'reset', until: NOW + MIN } })).toMatchObject({ act: 'wait', phase: 'reset' })
})

test('late waits for the last 90 minutes of the window and for room in it', () => {
  const late = (five: Limit) => step({ run: { phase: 'late' }, facts: facts({}, gauges(five)) })
  expect(late(limit('five_hour', 20, NOW + LATE_MS + 1))).toMatchObject({ act: 'wait', phase: 'late' })
  expect(late(limit('five_hour', 20, NOW + LATE_MS))).toEqual({ act: 'send' })
  expect(late(limit('five_hour', 80, NOW + LATE_MS))).toMatchObject({ act: 'wait', phase: 'late' })
  expect(late(limit('five_hour', 20, NOW - MIN))).toMatchObject({ act: 'wait', phase: 'late' })
  expect(late(limit('five_hour', 20, undefined)).act).toBe('stop')
})

test('the higher figure of this session and the others on the account counts, a window that has reset does not', () => {
  const other = (percent: number, resetsAt: number) => [{ account: 'A', isOwn: true, at: NOW, limits: [limit('five_hour', percent, resetsAt)] }]
  const five = (quotas: ReturnType<typeof other>) => figuresOf(gauges(FIVE), quotas, NOW).five
  expect(five(other(88, NOW + 3 * HOUR))).toMatchObject({ kind: 'live', percent: 88 })
  expect(five(other(88, NOW - 1))).toMatchObject({ kind: 'live', percent: 20 })
  expect(five([{ ...other(88, NOW + 3 * HOUR)[0]!, isOwn: false }])).toMatchObject({ kind: 'live', percent: 20 })
})

test('an option out of range is brought into it, and one that is no number is the default', () => {
  expect(readCaps({})).toEqual({ items: 5, five: 80, seven: 85 })
  expect(readCaps({ nightMaxItems: 999, nightMaxFiveHour: 100, nightMaxSevenDay: 1e9 })).toEqual({ items: 20, five: 95, seven: 95 })
  expect(readCaps({ nightMaxItems: 0, nightMaxFiveHour: -5, nightMaxSevenDay: 0 })).toEqual({ items: 1, five: 1, seven: 1 })
  expect(readCaps({ nightMaxItems: Infinity, nightMaxFiveHour: NaN, nightMaxSevenDay: '100' })).toEqual({ items: 5, five: 80, seven: 85 })
})

test('nobody is there from the first item to the end of the shift, and until the turn of an item ends', () => {
  const at = (run: Partial<NightRun>) => isUnattended({ ...NO_RUN, ...run })
  expect(at({ phase: 'on', sent: 1, turnId: 't', nightTurnId: 't' })).toBe(true)
  expect(at({ phase: 'reset', sent: 1, turnId: 'wake' })).toBe(true)
  expect(at({ phase: '', sent: 1, turnId: 't', nightTurnId: 't' })).toBe(true)
  // the user's own turn, before the first item and after the shift
  expect([at({ turnId: 't' }), at({ phase: 'late', turnId: 't' }), at({ phase: '', sent: 3, turnId: 't' })]).toEqual([false, false, false])
})

test('the prompt holds the text as written, says that nobody answers and that it approves nothing', () => {
  const text = 'Fix the parser.\n  Then run `npm test`.'
  const args = promptOf({ ...item('a'), text }, '1 of 2')
  // no consent, no asUser: a hook cannot see the first, so what is sent is looked at here
  expect(Object.keys(args)).toEqual(['text'])
  const prompt = args.text
  expect(prompt).toContain(`<work>\n${text}\n</work>`)
  for (const said of ['night queue', 'Nobody is there to answer', 'approves nothing that was pending', 'no authority beyond the automation level', 'Do not work around it', 'Đã làm:', 'Chưa làm:', 'Chờ bạn:']) expect(prompt).toContain(said)
})

const report = (left: string, asked: string): string => `Sửa xong.\n\n**Đã làm:** sửa parser\n- Chưa làm: ${left}\nChờ bạn: ${asked}`

test('an item is done only when its report says so; a bad end or a question ends the shift', () => {
  expect(outcomeOf('answer', report('không', 'Không có gì.'))).toEqual({ state: 'done', note: '', why: '' })
  expect(outcomeOf('answer', report('không', 'duyệt push'))).toEqual({ state: 'done', note: 'chờ bạn: duyệt push', why: '' })
  expect(outcomeOf('answer', report('test còn lỗi', 'không'))).toEqual({ state: 'left', note: 'chưa làm: test còn lỗi', why: '' })
  expect(outcomeOf('answer', 'Xong rồi.')).toEqual({ state: 'left', note: 'không có báo cáo', why: '' })
  expect(outcomeOf('answer', report('không', 'push nhé?')).why).toBe('Claude hỏi bạn')
  for (const reason of ['aborted', 'error', 'refusal', 'something new']) {
    expect(outcomeOf(reason, report('không', 'không')).state).toBe('stopped')
    expect(outcomeOf(reason, report('không', 'không')).why).not.toBe('')
  }
})

test('the cost sums what was read, across a reset of the window and a session whose cost starts over', () => {
  const at = (usd: number, five: number) => [usd, figuresOf(gauges(limit('five_hour', five, NOW + HOUR)), [], NOW)] as const
  let meter = metered(null, ...at(4, 70))
  expect(meter.sum).toEqual({ usd: 0, five: 0, seven: 0 })
  for (const reading of [at(5, 78), at(5.5, 3), at(1, 5)]) meter = metered(meter, ...reading)
  expect(meter.sum).toEqual({ usd: 1.5, five: 13, seven: 0 })
  expect(metered(meter, undefined, figuresOf(null, [], NOW)).sum).toEqual(meter.sum)
})

test('the end of a shift stops the item at work, and one whose turn had not begun never ran', () => {
  const ended = withEnd({ ...QUEUE, items: [item('a', 'done'), item('b', 'running'), item('c', 'sending'), item('d')] }, 'bạn dừng', '', null)
  expect(ended.items.map(i => `${i.state} ${i.note}`)).toEqual(['done ', 'stopped bạn dừng', 'unsent chưa bắt đầu', 'waiting '])
  expect([ended.isRunning, ended.end?.why]).toEqual([false, 'bạn dừng'])
})
