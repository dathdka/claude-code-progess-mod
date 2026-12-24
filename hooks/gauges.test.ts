import { expect, test } from 'claude-code/testing'

import { contextAlarm, freshLimitAlerts, limitName, quotaRow, readingsFromUsage, resetNote, resetText } from './gauges'

const NOW = 1_700_000_000_000
const MINUTE = 60_000
const textOf = (row: ReturnType<typeof quotaRow>): string => row.map(s => s.text).join('')

test('context comes from percent, else from tokens over window, rounded and clamped', () => {
  expect(readingsFromUsage({ context: { tokens: 1, window: 1, percent: 62.4 }, rateLimits: [] }).context).toBe(62)
  expect(readingsFromUsage({ context: { tokens: 250, window: 1000 }, rateLimits: [] }).context).toBe(25)
  expect(readingsFromUsage({ context: { percent: 140 }, rateLimits: [] }).context).toBe(100)
  expect(readingsFromUsage({ context: { percent: -3 }, rateLimits: [] }).context).toBe(0)
  expect(readingsFromUsage({ context: { tokens: 5, window: 0 }, rateLimits: [] }).context).toBeUndefined()
  expect(readingsFromUsage({ context: {}, rateLimits: [] }).context).toBeUndefined()
})

test('junk usage gives no readings and never throws', () => {
  for (const junk of [undefined, null, 5, 'x', [], {}, { context: 'x', rateLimits: 'y' }, { context: { percent: Number.NaN }, rateLimits: [null, 3, {}] }]) {
    expect(readingsFromUsage(junk)).toEqual({ context: undefined, limits: [] })
  }
})

test('only five_hour and seven_day limits are kept, once each, in that order', () => {
  const usage = {
    context: {},
    rateLimits: [
      { kind: 'seven_day', percentUsed: 9 },
      { kind: 'spend_limit', percentUsed: 50 },
      { kind: 'five_hour', percentUsed: 31.6, resetsAt: '2026-10-16T03:10:00.000Z' },
      { kind: 'five_hour', percentUsed: 99 },
      { kind: 'seven_day', percentUsed: 'many' },
    ],
  }
  expect(readingsFromUsage(usage).limits).toEqual([
    { kind: 'five_hour', percent: 32, resetsAt: '2026-10-16T03:10:00.000Z' },
    { kind: 'seven_day', percent: 9, resetsAt: undefined },
  ])
})

const limit = (kind: 'five_hour' | 'seven_day', percent: number, resetsAt?: string) => ({ kind, percent, resetsAt })

const filledCells = (row: ReturnType<typeof quotaRow>, fill: string | undefined): number => row.filter(s => s.fill === fill).reduce((sum, s) => sum + s.text.length, 0)

test('each reading has a column with its name and figure, its bar behind them, and the columns fill the width', () => {
  const row = quotaRow({ context: 50, limits: [limit('five_hour', 25), limit('seven_day', 0)] }, 40)
  expect(textOf(row)).toBe('Context  50%  5 giờ    25%  7 ngày    0%')
  // columns of 12 cells: 50%, 25% and none of them, and the two gaps are bare
  expect([filledCells(row, 'full'), filledCells(row, 'rest'), filledCells(row, undefined)]).toEqual([9, 27, 4])
})

test('a context not known yet keeps its column, so the others stay in place; no reading at all gives no row', () => {
  const limits = [limit('five_hour', 1), limit('seven_day', 72)]
  const [known, unknown] = [quotaRow({ context: 11, limits }, 50), quotaRow({ context: undefined, limits }, 50)].map(textOf)
  expect(unknown?.startsWith('Context')).toBe(true)
  expect(unknown?.slice(0, 16).trimEnd().endsWith('–')).toBe(true)
  expect(unknown?.slice(16)).toBe(known?.slice(16))
  expect(quotaRow({ context: undefined, limits: [] }, 40)).toEqual([])
})

test('a pane with room for one column gives it to a window rather than to an unknown context', () => {
  expect(textOf(quotaRow({ context: undefined, limits: [limit('five_hour', 31)] }, 20))).toBe('5 giờ            31%')
})

test('a figure at 80% or more takes the warning tone, and so does its bar', () => {
  const last = (percent: number) => quotaRow({ context: percent, limits: [] }, 40).at(-1)?.tone
  expect([last(79), last(80)]).toEqual(['text', 'warn'])
  const fills = (percent: number) => quotaRow({ context: percent, limits: [] }, 40)[0]?.fill
  expect([fills(79), fills(80)]).toEqual(['full', 'hot'])
})

test('the title says when a hot window resets: both when they fit, else the one that resets first', () => {
  const at = (minutes: number) => new Date(NOW + minutes * MINUTE).toISOString()
  const both = [limit('five_hour', 85, at(130)), limit('seven_day', 91, at(40))]
  expect(resetNote([limit('five_hour', 79, at(130))], NOW, 60, '')).toBe('')
  expect(resetNote([limit('five_hour', 85)], NOW, 60, '')).toBe('')
  expect(resetNote([limit('five_hour', 85, at(130))], NOW, 60, 'B')).toBe('B 5 giờ reset 2h10m')
  expect(resetNote(both, NOW, 60, '')).toBe('5 giờ reset 2h10m, 7 ngày reset 40m')
  expect(resetNote(both, NOW, 20, '')).toBe('7 ngày reset 40m')
  expect(resetNote(both, NOW, 10, '')).toBe('')
})

test('reset text counts up to whole minutes and ignores a missing, junk or past time', () => {
  expect(resetText(new Date(NOW + 40 * MINUTE).toISOString(), NOW)).toBe('40m')
  expect(resetText(new Date(NOW + 40 * MINUTE + 1).toISOString(), NOW)).toBe('41m')
  expect(resetText(new Date(NOW + 60 * MINUTE).toISOString(), NOW)).toBe('1h00m')
  expect(resetText(new Date(NOW + 130 * MINUTE).toISOString(), NOW)).toBe('2h10m')
  expect(resetText(undefined, NOW)).toBeUndefined()
  expect(resetText('soon', NOW)).toBeUndefined()
  expect(resetText(new Date(NOW - MINUTE).toISOString(), NOW)).toBeUndefined()
})

test('the limit names are 5h and 7d', () => {
  expect(limitName('five_hour')).toBe('5h')
  expect(limitName('seven_day')).toBe('7d')
})

test('the context alarm fires once per crossing of 80% and re-arms only below 70%', () => {
  let armed = true
  const feed = (percent: number | undefined): boolean => {
    const next = contextAlarm(armed, percent)
    armed = next.isArmed

    return next.shouldFire
  }
  expect([62, 79, 80, 85, 75, 72, 81, 69, 80].map(feed)).toEqual([false, false, true, false, false, false, false, false, true])
  expect(feed(undefined)).toBe(false)
})

test('a limit alert fires once per window, again for a later window or after a dip, never for a jittering reset time', () => {
  const at = (percent: number, resetsAt?: string) => ({ kind: 'five_hour' as const, percent, resetsAt })
  const first = freshLimitAlerts(new Map(), [at(91, '2026-10-16T03:10:00.000Z'), { kind: 'seven_day', percent: 40, resetsAt: undefined }])
  expect(first.fresh.length).toBe(1)
  expect(freshLimitAlerts(first.announced, [at(92, '2026-10-16T03:10:00.000Z')]).fresh).toEqual([])
  expect(freshLimitAlerts(first.announced, [at(92, '2026-10-16T03:10:00.900Z')]).fresh).toEqual([])
  expect(freshLimitAlerts(first.announced, [at(92, '2026-10-16T08:10:00.000Z')]).fresh.length).toBe(1)
  const dipped = freshLimitAlerts(first.announced, [at(50, '2026-10-16T03:10:00.000Z')])
  expect(freshLimitAlerts(dipped.announced, [at(95, '2026-10-16T03:10:00.000Z')]).fresh.length).toBe(1)
  const noReset = freshLimitAlerts(new Map(), [at(91)])
  expect(noReset.fresh.length).toBe(1)
  expect(freshLimitAlerts(noReset.announced, [at(93)]).fresh).toEqual([])
  expect(freshLimitAlerts(new Map(), [at(89)]).fresh).toEqual([])
})

test('a narrow pane drops the last columns, never the first, and the row is as wide as the pane', () => {
  const readings = { context: 100, limits: [limit('five_hour', 100), limit('seven_day', 100)] }
  const names = (width: number) => ['Context', '5 giờ', '7 ngày'].filter(n => textOf(quotaRow(readings, width)).includes(n))
  expect(names(40)).toEqual(['Context', '5 giờ', '7 ngày'])
  expect(names(39)).toEqual(['Context', '5 giờ'])
  expect(names(25)).toEqual(['Context'])
  for (let width = 12; width < 100; width += 1) expect(textOf(quotaRow(readings, width)).length).toBe(width)
})
