import { expect, test } from 'claude-code/testing'

import { contextAlarm, freshLimitAlerts, limitName, quotaRows, readingsFromUsage, resetText } from './gauges'

const NOW = 1_700_000_000_000
const MINUTE = 60_000
const texts = (rows: ReturnType<typeof quotaRows>): string[] => rows.map(row => row.map(s => s.text).join(''))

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

test('each reading has a column with its name, its figure and a bar, and the columns fill the width', () => {
  const rows = quotaRows({ context: 50, limits: [limit('five_hour', 25), limit('seven_day', 0)] }, NOW, 40)
  const bar = '━'.repeat(12)
  expect(texts(rows)).toEqual(['Context  50%  5 giờ    25%  7 ngày    0%', `${bar}  ${bar}  ${bar}`])
  expect(rows[1]?.filter(s => s.tone === 'muted' && s.text.includes('━')).map(s => s.text.length)).toEqual([6, 3])
})

test('a reading that is missing leaves its room to the others, and none at all gives no rows', () => {
  expect(texts(quotaRows({ context: undefined, limits: [limit('five_hour', 31)] }, NOW, 20))[0]).toBe('5 giờ            31%')
  expect(quotaRows({ context: undefined, limits: [] }, NOW, 40)).toEqual([])
})

test('a figure at 80% or more takes the warning tone, a limit also shows when it resets', () => {
  const figureTone = (percent: number) => quotaRows({ context: percent, limits: [] }, NOW, 40)[0]?.at(-1)?.tone
  expect(figureTone(79)).toBe('text')
  expect(figureTone(80)).toBe('warn')
  const barTone = (percent: number) => quotaRows({ context: percent, limits: [] }, NOW, 40)[1]?.[0]?.tone
  expect([barTone(79), barTone(80)]).toEqual(['muted', 'warn'])

  const resetsAt = new Date(NOW + 130 * MINUTE).toISOString()
  expect(texts(quotaRows({ context: 10, limits: [limit('five_hour', 85, resetsAt)] }, NOW, 40))[2]).toBe(`${' '.repeat(29)}reset 2h10m`)
  expect(quotaRows({ context: 10, limits: [limit('five_hour', 79, resetsAt)] }, NOW, 40).length).toBe(2)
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

test('a narrow pane drops the last columns, never the first, and no row is wider than the pane', () => {
  const resetsAt = new Date(NOW + 7000 * MINUTE).toISOString()
  const readings = { context: 100, limits: [limit('five_hour', 100, resetsAt), limit('seven_day', 100, resetsAt)] }
  const names = (width: number) => ['Context', '5 giờ', '7 ngày'].filter(n => texts(quotaRows(readings, NOW, width))[0]?.includes(n))
  expect(names(40)).toEqual(['Context', '5 giờ', '7 ngày'])
  expect(names(39)).toEqual(['Context', '5 giờ'])
  expect(names(25)).toEqual(['Context'])
  for (let width = 12; width < 100; width += 1) for (const row of texts(quotaRows(readings, NOW, width))) expect(row.length).toBeLessThanOrEqual(width)
  for (const width of [26, 41, 56, 92]) expect(texts(quotaRows(readings, NOW, width)).slice(0, 2).map(r => r.length)).toEqual([width, width])
})
