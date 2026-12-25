import { expect, test } from 'claude-code/testing'

import type { SessionRow } from '../types'
import { buildRows, newlyWaiting, parseTell, resolveTarget } from './overview'
import type { ProgressRecord, RegistryEntry } from './share'

const MIN = 60_000

const entry = (over: Partial<RegistryEntry>): RegistryEntry => ({
  sessionId: 'a',
  pid: 1,
  name: 'alpha',
  isUserNamed: false,
  isFromApp: false,
  kind: 'interactive',
  status: 'busy',
  statusSince: 0,
  startedAt: 0,
  ...over,
})
const record = (over: Partial<ProgressRecord>): ProgressRecord => ({
  v: 1,
  sessionId: 'a',
  done: 1,
  total: 3,
  current: 'doing it',
  updatedAt: 0,
  ...over,
})
const row = (over: Partial<SessionRow>): SessionRow => ({
  sessionId: 'a',
  name: 'alpha',
  status: 'busy',
  state: 'busy',
  statusSince: 0,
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

test('rows join the registry with the progress record by session id', () => {
  const [one] = buildRows('me', [entry({ sessionId: 'a' })], [record({ sessionId: 'a', done: 2, total: 5, current: 'x' })])
  expect(one).toEqual(row({ done: 2, total: 5, current: 'x' }))
})

test('a session without a record shows state only', () => {
  const [one] = buildRows('me', [entry({})], [])
  expect(one?.hasProgress).toBe(false)
  expect(one?.total).toBe(0)
})

test('the own session and sessions that are not interactive are left out', () => {
  const rows = buildRows('me', [entry({ sessionId: 'me' }), entry({ sessionId: 'b', kind: 'headless' }), entry({ sessionId: 'c' })], [])
  expect(rows.map(r => r.sessionId)).toEqual(['c'])
})

test('idle means waiting for you, busy is busy, any other word is other', () => {
  const rows = buildRows('me', [entry({ sessionId: 'i', status: 'idle' }), entry({ sessionId: 'b', status: 'busy' }), entry({ sessionId: 'x', status: 'dreaming' })], [record({ sessionId: 'i' })])
  const states = Object.fromEntries(rows.map(r => [r.sessionId, r.state]))
  expect(states).toEqual({ i: 'waiting', b: 'busy', x: 'other' })
})

test('an idle session whose tasks are all done is quiet, not waiting', () => {
  const [one] = buildRows('me', [entry({ status: 'idle' })], [record({ done: 3, total: 3 })])
  expect(one?.state).toBe('other')
  const [empty] = buildRows('me', [entry({ status: 'idle' })], [record({ done: 0, total: 0 })])
  expect(empty?.state).toBe('other')
})

test('waiting sessions come first, longest wait first, then busy newest first, then the rest by name', () => {
  const rows = buildRows(
    'me',
    [
      entry({ sessionId: 'b1', status: 'busy', startedAt: 100 }),
      entry({ sessionId: 'w2', status: 'idle', statusSince: 900 }),
      entry({ sessionId: 'o2', status: 'zzz', name: 'zeta' }),
      entry({ sessionId: 'b2', status: 'busy', startedAt: 500 }),
      entry({ sessionId: 'w1', status: 'idle', statusSince: 100 }),
      entry({ sessionId: 'o1', status: 'zzz', name: 'beta' }),
    ],
    [record({ sessionId: 'w1' }), record({ sessionId: 'w2' })],
  )
  expect(rows.map(r => r.sessionId)).toEqual(['w1', 'w2', 'b2', 'b1', 'o1', 'o2'])
})

test('a session without a name is shown by the start of its id', () => {
  const [one] = buildRows('me', [entry({ sessionId: '12345678-aaaa', name: '' })], [])
  expect(one?.name).toBe('12345678')
})

test('only a session that went from busy to idle is newly waiting, never on the first poll', () => {
  const now = [row({ sessionId: 'a', state: 'waiting', status: 'idle' }), row({ sessionId: 'b', state: 'waiting', status: 'idle' }), row({ sessionId: 'c', state: 'busy' })]
  expect(newlyWaiting(undefined, now)).toEqual([])
  const before = new Map([['a', 'busy'], ['b', 'idle'], ['c', 'busy']])
  expect(newlyWaiting(before, now).map(r => r.sessionId)).toEqual(['a'])
  expect(newlyWaiting(new Map(), now)).toEqual([])
})

test('a tell command is a name prefix, then the message', () => {
  expect(parseTell('alpha hello there')).toEqual({ query: 'alpha', text: 'hello there' })
  expect(parseTell('  alpha   spaced  out ')).toEqual({ query: 'alpha', text: 'spaced  out' })
  expect(parseTell('alpha')).toBeUndefined()
  expect(parseTell('   ')).toBeUndefined()
  expect(parseTell('')).toBeUndefined()
})

test('a name prefix picks exactly one session, ignoring case', () => {
  const rows = [row({ sessionId: 'aaaa1111-x', name: 'Sync giá AI' }), row({ sessionId: 'bbbb2222-y', name: 'syntax' }), row({ sessionId: 'cccc3333-z', name: 'docs' })]
  expect(resolveTarget(rows, 'DOC')).toEqual({ row: rows[2] })
  expect(resolveTarget(rows, 'sync')).toEqual({ row: rows[0] })
  expect(resolveTarget(rows, 'sy')).toEqual({ error: '"sy" matches: Sync giá AI (aaaa1111), syntax (bbbb2222)' })
  expect(resolveTarget(rows, 'zzz')).toEqual({ error: 'no session starts with "zzz"' })
})

test('an id prefix works too, and an exact name wins over longer ones', () => {
  const rows = [row({ sessionId: 'abc123', name: 'docs' }), row({ sessionId: 'def456', name: 'docs-old' })]
  expect(resolveTarget(rows, 'abc')).toEqual({ row: rows[0] })
  expect(resolveTarget(rows, 'docs')).toEqual({ row: rows[0] })
})

test('two sessions with the same name are told apart by their id prefix', () => {
  const rows = [row({ sessionId: 'aaaa1111-x', name: 'docs' }), row({ sessionId: 'bbbb2222-y', name: 'docs' })]
  expect(resolveTarget(rows, 'docs')).toEqual({ error: '"docs" matches: docs (aaaa1111), docs (bbbb2222)' })
  expect(resolveTarget(rows, 'aaaa')).toEqual({ row: rows[0] })
  expect(resolveTarget(rows, 'bbbb2222')).toEqual({ row: rows[1] })
})

test('a permission ask overrides a busy registry status and sorts by when it began', () => {
  const rows = buildRows('me', [
    entry({ sessionId: 'p', name: 'perm', status: 'busy', account: 'B' }),
    entry({ sessionId: 'i', name: 'idle', status: 'idle', statusSince: 50 }),
  ], [record({ sessionId: 'p', waiting: 'permission', waitingSince: 10 }), record({ sessionId: 'i', done: 1, total: 3 })])
  expect(rows.map(r => [r.name, r.state, r.waitKind, r.waitSince, r.account])).toEqual([
    ['perm', 'waiting', 'permission', 10, 'B'],
    ['idle', 'waiting', 'answer', 50, ''],
  ])
})

test('an idle session waits only for a question or unfinished tasks', () => {
  const states = buildRows('me', [
    entry({ sessionId: 'd', name: 'done', status: 'idle' }),
    entry({ sessionId: 'q', name: 'question', status: 'idle' }),
    entry({ sessionId: 'n', name: 'nolist', status: 'idle' }),
    entry({ sessionId: 'x', name: 'nomod', status: 'idle' }),
  ], [
    record({ sessionId: 'd', done: 3, total: 3 }),
    record({ sessionId: 'q', done: 3, total: 3, asks: true }),
    record({ sessionId: 'n', done: 0, total: 0 }),
  ]).map(r => [r.name, r.state, r.waitKind])
  expect(states).toEqual([
    ['question', 'waiting', 'answer'],
    ['done', 'other', ''],
    ['nolist', 'other', ''],
    ['nomod', 'other', ''],
  ])
})

test('a finished idle session that left a next step waits for you, and says for what', () => {
  const [one] = buildRows('me', [entry({ status: 'idle', statusSince: 50 })], [record({ done: 3, total: 3, next: 'Chờ OK: commit, push' })])
  expect([one?.state, one?.waitKind, one?.waitSince, one?.waitFor]).toEqual(['waiting', 'answer', 50, 'Chờ OK: commit, push'])
})

test('what a session waits for: the tool of a permission ask, else the next step, the question, the open task', () => {
  const waitFor = (status: string, over: Partial<ProgressRecord>) => buildRows('me', [entry({ status })], [record(over)])[0]?.waitFor
  expect(waitFor('busy', { waiting: 'permission', waitingSince: 1, waitingTool: 'Bash', next: 'n' })).toBe('Chờ duyệt: Bash')
  expect(waitFor('busy', { waiting: 'permission', waitingSince: 1 })).toBe('Chờ duyệt một thao tác')
  expect(waitFor('idle', { next: 'n', asks: true, reply: 'r' })).toBe('n')
  expect(waitFor('idle', { asks: true, reply: 'r' })).toBe('r')
  expect(waitFor('idle', { reply: 'r' })).toBe('Đang dở: doing it')
  expect(waitFor('idle', { current: '' })).toBe('Chờ câu trả lời của bạn')
  expect(waitFor('busy', { next: 'n' })).toBe('')
})

test('the sidebar lists the sessions the app started in the own account, and no others', () => {
  const others = [
    entry({ sessionId: 'app', account: 'A', isFromApp: true }),
    entry({ sessionId: 'cli', account: 'A' }),
    entry({ sessionId: 'other', account: 'B', isFromApp: true }),
  ]
  const listed = (entries: RegistryEntry[]) => buildRows('me', entries, []).filter(r => r.isInSidebar).map(r => r.sessionId)
  expect(listed([entry({ sessionId: 'me', account: 'A' }), ...others])).toEqual(['app'])
  expect(listed(others)).toEqual([])
})

test('of two accounts in one directory the sidebar lists the own one, and each row has its own label', () => {
  const entries = ['me', 'same', 'other', 'untold'].map(sessionId => entry({ sessionId, account: 'A', isFromApp: true }))
  const rows = buildRows('me', entries, [record({ sessionId: 'me', account: 'B' }), record({ sessionId: 'same', account: 'B' }), record({ sessionId: 'other', account: 'A' }), record({ sessionId: 'untold' })])
  expect(rows.filter(r => r.isInSidebar).map(r => r.sessionId)).toEqual(['same'])
  expect(Object.fromEntries(rows.map(r => [r.sessionId, r.account]))).toEqual({ same: 'B', other: 'A', untold: 'A' })
})
