import { expect, test } from 'claude-code/testing'

import type { SessionRow } from '../types'
import { besideSidebar, sessionGroups } from './sessiongroups'

const MIN = 60_000
const NOW = 100 * MIN
const row = (over: Partial<SessionRow>): SessionRow => ({
  sessionId: 'a',
  name: 'alpha',
  status: 'busy',
  state: 'busy',
  statusSince: NOW - 4 * MIN,
  startedAt: 0,
  hasProgress: true,
  done: 1,
  total: 3,
  current: 'doing it',
  account: '',
  waitKind: '',
  waitSince: 0,
  waitFor: '',
  ...over,
})
const waiting = (over: Partial<SessionRow> = {}) => row({ state: 'waiting', status: 'idle', waitKind: 'answer', waitSince: NOW - 4 * MIN, waitFor: 'Chờ OK: push', ...over })
const finished = (over: Partial<SessionRow> = {}) => row({ state: 'other', status: 'idle', ...over })
const texts = (rows: SessionRow[], width = 30) => sessionGroups(rows, NOW, width).map(g => [g.id, g.count, ...g.lines.map(l => l.cells.map(s => s.text).join(''))])

test('the sessions are grouped by state, a waiting one also says what it waits for', () => {
  expect(texts([waiting(), row({ name: 'beta' }), finished({ name: 'gamma' })])).toEqual([
    ['waiting', 1, 'alpha                       4m', 'Chờ OK: push'],
    ['busy', 1, 'beta                     1 / 3'],
    ['finished', 1, 'gamma                       4m'],
  ])
})

test('a group without sessions is left out', () => {
  expect(texts([row({})]).map(g => g[0])).toEqual(['busy'])
  expect(texts([])).toEqual([])
})

test('account labels take a column of their own, the same in every group', () => {
  expect(texts([waiting({ account: 'B' }), row({ name: 'beta', account: '' })])).toEqual([
    ['waiting', 1, 'B alpha                     4m', '  Chờ OK: push'],
    ['busy', 1, '  beta                   1 / 3'],
  ])
})

test('a busy session without a list shows its name alone, an unknown status shows its word', () => {
  expect(texts([row({ hasProgress: false, done: 0, total: 0 }), finished({ status: 'dreaming' })])).toEqual([
    ['busy', 1, 'alpha'.padEnd(30)],
    ['finished', 1, 'alpha              dreaming 4m'],
  ])
})

test('a long name or text is cut, never the figure at the right edge', () => {
  const [group] = texts([waiting({ name: 'n'.repeat(60), waitFor: 'w'.repeat(60), account: 'A' })])
  expect(group?.slice(2)).toEqual([`A ${'n'.repeat(23)}…  4m`, `  ${'w'.repeat(27)}…`])
})

test('a long group is cut, its count is not', () => {
  const many = Array.from({ length: 9 }, (_, i) => i)
  const groups = sessionGroups([...many.map(() => waiting()), ...many.map(() => row({})), ...many.map(() => finished())], NOW, 30)
  expect(groups.map(g => [g.count, g.lines.length])).toEqual([[9, 10], [9, 5], [9, 3]])
})

test('a row kept from an older version, without the text it waits for, is still drawn', () => {
  const { waitFor: _dropped, ...old } = waiting()
  expect(texts([old as SessionRow])[0]?.length).toBe(4)
})

test('beside the sidebar only those of its sessions that wait are listed', () => {
  const rows = [waiting({ sessionId: 'w', isInSidebar: true }), row({ sessionId: 'b', isInSidebar: true }), finished({ sessionId: 'f', isInSidebar: true }), finished({ sessionId: 'cli' })]
  expect(besideSidebar(rows).map(r => r.sessionId)).toEqual(['w', 'cli'])
})

test('for the desktop app each session is one row of three cells: name, what it waits for, and the figure at the edge', () => {
  const groups = sessionGroups([waiting({ account: 'B' }), row({ name: 'beta' }), finished({ name: 'gamma' })], NOW, 30, true)
  expect(groups.map(g => g.lines.map(l => l.cells.map(s => s.text)))).toEqual([[['alpha', 'Chờ OK: push', '4m']], [['beta', '', '1 / 3']], [['gamma', '', '4m']]])
  expect(groups.map(g => g.lines[0]?.press?.name)).toEqual(['alpha', undefined, undefined])
})
