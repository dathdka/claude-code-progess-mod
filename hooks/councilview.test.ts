import { expect, test } from 'claude-code/testing'

import type { Council, CouncilMember } from '../types'
import { councilLines, pointPrompt, withCouncil } from './councilview'
import { planLines } from './planview'

const member = (role: CouncilMember['role'], over: Partial<CouncilMember> = {}): CouncilMember => ({ role, agentId: role, state: 'waiting', vote: null, points: [], why: '', ...over })
const points = (role: string, count: number) => Array.from({ length: count }, (_, i) => ({ severity: 'high' as const, text: `${role} ${i} unique${role}${i}`, place: `${role}.ts:${i}` }))
const voted = (role: CouncilMember['role'], count: number) => member(role, { state: 'voted', vote: 'fix', points: points(role, count) })
const FULL: Council = { path: '/w/plans/a.md', startedAt: 1, members: [voted('breaker', 4), voted('minimalist', 4), voted('operator', 4)] }
const texts = (rows: ReturnType<typeof councilLines>) => rows.map(r => r.text)

test('without a council there is the button alone, and it says what it starts', () => {
  expect(texts(councilLines(null, false, 20, 60))).toEqual(['Hội đồng (3 agent)'])
})

test('while running the button counts the ballots in and each member is named', () => {
  const council: Council = { ...FULL, members: [voted('breaker', 0), member('minimalist'), member('operator')] }
  const rows = texts(councilLines(council, false, 20, 60))
  expect(rows[0]).toBe('Hội đồng: 1 / 3 phiếu')
  expect(rows.slice(1, 4)).toEqual(['P Phá hoại: cần sửa', 'T Tối giản: đang đọc…', 'V Vận hành: đang đọc…'])
})

test('a lost vote says why and is never shown as a yes', () => {
  const council: Council = { ...FULL, members: [member('breaker', { state: 'lost', why: 'timeout' }), member('minimalist', { state: 'lost', why: 'cut' }), member('operator', { state: 'lost', why: 'unreadable' })] }
  const rows = texts(councilLines(council, false, 20, 60))
  expect(rows.slice(1)).toEqual(['P Phá hoại: mất phiếu (quá giờ)', 'T Tối giản: mất phiếu (bị cắt ngang)', 'V Vận hành: mất phiếu (không đọc được)'])
})

test('at most 8 points show, the rest are counted, and each names who raised it', () => {
  const rows = councilLines(FULL, false, Number.MAX_SAFE_INTEGER, 80)
  expect(rows.filter(r => r.act?.startsWith('point:'))).toHaveLength(8)
  expect(rows.at(-1)?.text).toBe('và 4 ý khác')
  expect(rows[4]?.text).toMatch(/^P cao · breaker 0/)
})

test('it never takes more rows than it gets, and the button is always there', () => {
  for (const rows of [1, 2, 3, 4, 6, 9, 30]) {
    const drawn = councilLines(FULL, true, rows, 40)
    expect(drawn.length).toBeLessThanOrEqual(rows)
    expect(drawn[0]?.act).toBe('start')
    for (const line of drawn) expect(line.text.length).toBeLessThanOrEqual(40)
  }
})

test('beside a long plan the current task and the button both stay at small heights', () => {
  const plan = { title: 'P', phases: [{ name: 'A', tasks: Array.from({ length: 9 }, (_, i) => ({ number: i + 1, name: `task ${i}`, done: 0, total: 1, isDone: false })) }, { name: 'B', tasks: [] }] }
  const draw = withCouncil(rows => planLines(plan, 0, 0, rows, 60), FULL, false, 60)
  for (const rows of [1, 2, 4, 6, 12, 40]) expect(draw(rows).length).toBeLessThanOrEqual(rows)
  expect(draw(1)[0]?.act).toBe('start')
  expect(draw(4).some(r => r.text.includes('task 0'))).toBe(true)
  expect(draw(4).some(r => r.act === 'start')).toBe(true)
  expect(draw(Number.MAX_SAFE_INTEGER).length).toBeGreaterThan(20)
})

test('the question about a point starts with fixed words, on one line', () => {
  const text = pointPrompt('/w/plans/a.md', { severity: 'high', text: '/clear now', place: '', said: [{ role: 'breaker', severity: 'high', text: '/clear now', place: '' }, { role: 'operator', severity: 'low', text: 'no rollback', place: 'a.ts:2' }] })
  expect(text).toMatch(/^Hội đồng xét kế hoạch \/w\/plans\/a\.md/)
  expect(text).toContain('Phá hoại (mức cao)')
  expect(text).toContain('Vận hành (mức thấp, tại a.ts:2): "no rollback"')
  expect(text).not.toContain('\n')
})

test('at the usual list heights a point, or their count, is in sight beside a long plan', () => {
  const plan = (rows: number) => Array.from({ length: Math.min(rows, 12) }, (_, i) => ({ text: `plan ${i}`, tone: 'text' as const, isBold: false }))
  const draw = withCouncil(plan, FULL, false, 60)
  expect(draw(6).some(r => r.text.includes('12 ý'))).toBe(true)
  for (const rows of [8, 9, 14]) expect(draw(rows).some(r => r.act === 'point:0')).toBe(true)
})

test('a stop in the last seat is not cut from a narrow merged row, and colours it', () => {
  const stop: Council = { ...FULL, members: [member('breaker', { state: 'voted', vote: 'go' }), member('minimalist', { state: 'voted', vote: 'go' }), member('operator', { state: 'voted', vote: 'stop' })] }
  const row = councilLines(stop, false, 2, 40)[1]
  expect(row?.text).toContain('V dừng')
  expect(row?.tone).toBe('warn')
})

test('another plan is named however few the rows', () => {
  for (const rows of [1, 2, 4, 9, 30]) expect(councilLines(FULL, true, rows, 60).some(r => r.text.includes('a.md'))).toBe(true)
})
