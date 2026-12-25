import { expect, test } from 'claude-code/testing'

import type { AccountQuota } from '../types'
import { accountRows, otherQuotaRows, parseQuota, quotaRecord, quotaRowsFor } from './quota'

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

test('side by side every account has the same line, the own label standing out', () => {
  const rows = accountRows([quota({ account: 'A' }), quota({ isOwn: true })], NOW, 44)
  expect(texts(rows).map(t => t.slice(0, 11))).toEqual(['A 5 giờ 63%', 'B 5 giờ 63%'])
  expect(rows.map(r => r[0]?.isBold === true)).toEqual([false, true])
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

test('the rows depend on the height of the pane alone: all of them, the own row last, none where the list would lose its place', () => {
  const rows = [[{ text: 'own', tone: 'text' as const }], [{ text: 'other', tone: 'text' as const }]]
  const kept = (bodyRows: number) => quotaRowsFor(rows, bodyRows).map(r => r[0]?.text)
  expect([kept(60), kept(15), kept(14), kept(13), kept(8)]).toEqual([['own', 'other'], ['own', 'other'], ['own'], [], []])
})
