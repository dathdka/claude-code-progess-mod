import { expect, test } from 'claude-code/testing'

import type { AccountQuota } from '../types'
import { quotaRows } from './gauges'
import { fitQuota, otherQuotaRows, parseQuota, quotaRecord } from './quota'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const NOW = 1_700_000_000_000
const at = (ms: number) => new Date(ms).toISOString()
const quota = (over: Partial<AccountQuota> = {}): AccountQuota => ({
  account: 'B',
  isOwn: false,
  at: NOW - 12 * MINUTE,
  limits: [
    { kind: 'five_hour', percent: 63, resetsAt: at(NOW + 130 * MINUTE) },
    { kind: 'seven_day', percent: 40, resetsAt: at(NOW + 3 * DAY) },
  ],
  ...over,
})
const texts = (rows: ReturnType<typeof otherQuotaRows>): string[] => rows.map(row => row.map(s => s.text).join(''))

test('a written quota reads back the same, with its time', () => {
  const { limits } = quota()
  expect(parseQuota(quotaRecord(limits, NOW))).toEqual({ at: NOW, limits })
})

test('a half-written, foreign or empty quota file reads as none, figures out of range are clamped', () => {
  for (const junk of ['', '{', '[]', 'null', '{"v":2}', '{"v":1,"at":"x","rateLimits":[]}', `{"v":1,"at":${NOW},"rateLimits":[]}`]) {
    expect(parseQuota(junk)).toBeUndefined()
  }
  expect(parseQuota(`{"v":1,"at":${NOW},"rateLimits":[{"kind":"five_hour","percentUsed":400}]}`)?.limits[0]?.percent).toBe(100)
})

test('another account takes one line: its figures, and how old they are at the edge', () => {
  expect(texts(otherQuotaRows([quota()], NOW, 44))).toEqual([`B 5 giờ 63%  7 ngày 40%${' '.repeat(12)}12m trước`])
})

test('the own account and one without a label or figures get no line', () => {
  expect(otherQuotaRows([quota({ isOwn: true }), quota({ limits: [] })], NOW, 44)).toEqual([])
})

test('a window that has reset since the reading shows no old figure, and a week-old reading is dropped', () => {
  const [five, seven] = quota().limits
  const past = quota({ limits: [{ ...five!, percent: 95, resetsAt: at(NOW - MINUTE) }, seven!] })
  const row = otherQuotaRows([past], NOW, 60)
  expect(texts(row)[0]).toMatch(/^B 5 giờ đã reset {2}7 ngày 40%/)
  expect(row[0]?.some(s => s.tone === 'warn')).toBe(false)
  expect(otherQuotaRows([quota({ at: NOW - 8 * DAY })], NOW, 60)).toEqual([])
})

test('a hot window of another account turns red and says when it resets', () => {
  const [five] = quota().limits
  const row = otherQuotaRows([quota({ limits: [{ ...five!, percent: 91 }] })], NOW, 60)
  expect(texts(row)[0]).toMatch(/^B 5 giờ 91% \(reset 2h10m\)/)
  expect(row[0]?.find(s => s.text.includes('91%'))?.tone).toBe('warn')
})

test('a narrow pane drops the age, never the figures', () => {
  expect(texts(otherQuotaRows([quota()], NOW, 26))).toEqual(['B 5 giờ 63%  7 ngày 40%'])
})

test('a short pane gives up the row of bars, then the reset times, and keeps the figures of both accounts longest', () => {
  const line = (text: string) => [{ text, tone: 'text' as const }]
  const own = [line('figures'), line('bars'), line('resets')]
  const others = [line('other')]
  const kept = (rows: number) => fitQuota(own, others, rows).map(l => l.map(s => s.text).join(''))
  expect(kept(4)).toEqual(['figures', 'bars', 'resets', 'other'])
  expect(kept(3)).toEqual(['figures', 'resets', 'other'])
  expect(kept(2)).toEqual(['figures', 'other'])
  expect(kept(1)).toEqual(['figures'])
  expect(kept(0)).toEqual([])
})

test('without a row of their own the bars lie behind the figures, as long as they were', () => {
  const rows = quotaRows({ context: 25, limits: [{ kind: 'five_hour', percent: 90, resetsAt: undefined }] }, NOW, 42)
  const [figures] = fitQuota(rows, [], 1)
  if (figures === undefined) throw new Error('no figures')
  const cells = (fill: string | undefined) => figures.filter(s => s.fill === fill).reduce((sum, s) => sum + s.text.length, 0)

  expect(figures.map(s => s.text).join('')).toBe(rows[0]?.map(s => s.text).join(''))
  // two columns of 20 cells: 25% and 90% of them, and the gap between the two is bare
  expect([cells('full'), cells('hot'), cells('rest'), cells(undefined)]).toEqual([5, 18, 17, 2])
})
