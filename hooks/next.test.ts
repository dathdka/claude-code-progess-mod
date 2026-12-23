import { expect, test } from 'claude-code/testing'

import type { Board, FlowTask, SessionRow } from '../types'
import { NEXT_ROWS, nextLines, nextUp } from './next'

const NOW = 1_700_000_000_000
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

const row = (name: string, change: Partial<SessionRow> = {}): SessionRow => ({
  sessionId: name, name, status: 'idle', state: 'waiting', statusSince: NOW, startedAt: NOW, hasProgress: true, done: 0, total: 0, current: '', account: 'A', waitKind: 'answer', waitSince: NOW - 5 * MIN, waitFor: `${name} needs an OK`, ...change,
})
const task = (key: string, change: Partial<FlowTask> = {}): FlowTask => ({
  key, name: key, title: `Title of ${key}`, tag: '', step: 3, group: 'you', since: NOW - DAY, status: `Status of ${key}`, isStuck: false, trail: [{ name: 'Check', state: 'now', text: '', when: '' }], notes: [], links: [], prompt: '', branches: [], ...change,
})
const board = (tasks: FlowTask[], todo = 0): Board => ({ at: NOW, problem: '', tasks, todo, done: 0, newsSince: '', news: [], built: [] })
const titles = (rows: SessionRow[], b: Board | null) => nextUp(rows, b, NOW).title

test('a permission dialog comes first, then the answer that waited longest, then the tasks', () => {
  const asking = row('asking', { waitKind: 'permission', waitSince: NOW - MIN })
  const old = row('old', { waitSince: NOW - 3 * HOUR })
  expect(titles([row('young'), old, asking], board([task('a')]))).toBe('Sang phiên asking để duyệt')
  expect(titles([row('young'), old], board([task('a')]))).toBe('Trả lời phiên old')
  expect(titles([], board([task('a')]))).toBe('Check: Title of a')
})

test('a stuck task goes before an older one, and a session left for over a day after the tasks', () => {
  const stuck = task('stuck', { isStuck: true, since: NOW - 6 * DAY })
  const older = task('older', { since: NOW - 9 * DAY })
  expect(titles([row('left', { waitSince: NOW - 2 * DAY })], board([older, stuck]))).toBe('Check: Title of stuck')
  expect(titles([row('left', { waitSince: NOW - 2 * DAY })], board([]))).toBe('Trả lời phiên left')
})

test('a task stuck with somebody else is worth a reminder; one that merely waits, runs or has landed is not', () => {
  expect(titles([], board([task('b', { group: 'other', isStuck: true })]))).toBe('Nhắc: Title of b')
  const quiet = [task('c', { group: 'other' }), task('d', { group: 'work' }), task('e', { group: 'landed' })]
  expect(nextUp([row('busy', { state: 'busy' })], board(quiet), NOW).target).toBeUndefined()
})

test('it says why, for how long, and what a press opens', () => {
  const waiting = nextUp([row('s')], null, NOW)
  expect([waiting.why, waiting.age, waiting.target]).toEqual(['s needs an OK', '5m', { kind: 'session', row: row('s') }])
  const due = nextUp([], board([task('a')]), NOW)
  expect([due.why, due.age, due.target]).toEqual(['Status of a', '1 ngày', { kind: 'task', key: 'a' }])
})

test('with nothing to do it says so, and how many tasks nobody began', () => {
  expect(nextUp([], board([], 3), NOW)).toEqual({ title: 'Không có gì đang chờ bạn.', why: 'Còn 3 việc chưa bắt đầu.', age: '' })
})

test('it always takes the same number of rows, none of them empty or wider than the pane', () => {
  for (const next of [nextUp([row('a name that is much longer than the pane is wide')], null, NOW), nextUp([], null, NOW)]) {
    const lines = nextLines(next, 30)
    const texts = lines.map(l => l.cells.map(c => c.text).join(''))
    expect(lines).toHaveLength(NEXT_ROWS)
    expect(texts.every(t => t.length > 0 && t.length <= 30)).toBe(true)
  }
})
