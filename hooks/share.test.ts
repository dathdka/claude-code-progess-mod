import { expect, test } from 'claude-code/testing'

import { CURRENT_MAX, EMPTY_RESUME, RECORD_VERSION, TEXT_MAX, parseRecord, parseRegistry, progressRecord } from './share'

const ITEMS = [
  { id: '0', label: 'first', status: 'completed' },
  { id: '1', label: 'second', status: 'in_progress' },
  { id: '2', label: 'third', status: 'pending' },
] as const

test('a record counts done and total and names the task in progress', () => {
  expect(progressRecord('s1', ITEMS, 1000)).toEqual({
    v: RECORD_VERSION,
    sessionId: 's1',
    done: 1,
    total: 3,
    current: 'second',
    updatedAt: 1000,
  })
})

test('a record with no task in progress has an empty current, and a long label is cut', () => {
  expect(progressRecord('s1', [], 5)).toEqual({ v: 1, sessionId: 's1', done: 0, total: 0, current: '', updatedAt: 5 })
  const long = [{ id: '0', label: 'x'.repeat(200), status: 'in_progress' }] as const
  expect(progressRecord('s1', long, 5).current.length).toBe(CURRENT_MAX)
})

test('a record survives the round trip through JSON', () => {
  const record = progressRecord('s1', ITEMS, 1000)
  expect(parseRecord(JSON.stringify(record))).toEqual(record)
})

test('parseRecord refuses junk, other versions and wrong types', () => {
  const good = { v: 1, sessionId: 's1', done: 1, total: 2, current: '', updatedAt: 9 }
  expect(parseRecord('')).toBeUndefined()
  expect(parseRecord('{"v":1,"sessionId":"s1","done":1')).toBeUndefined()
  expect(parseRecord('[]')).toBeUndefined()
  expect(parseRecord('null')).toBeUndefined()
  expect(parseRecord(JSON.stringify({ ...good, v: 2 }))).toBeUndefined()
  expect(parseRecord(JSON.stringify({ ...good, sessionId: '' }))).toBeUndefined()
  expect(parseRecord(JSON.stringify({ ...good, done: '1' }))).toBeUndefined()
  expect(parseRecord(JSON.stringify({ ...good, total: -1 }))).toBeUndefined()
  expect(parseRecord(JSON.stringify({ ...good, current: 3 }))).toBeUndefined()
  expect(parseRecord(JSON.stringify(good))).toEqual(good)
})

test('parseRegistry reads a session file and fills what is missing', () => {
  const text = JSON.stringify({
    pid: 42,
    sessionId: 'abc',
    name: 'Sync giá AI',
    isUserNamed: false,
    kind: 'interactive',
    status: 'idle',
    statusUpdatedAt: 7000,
    startedAt: 1000,
    cwd: '/x',
  })
  expect(parseRegistry(text)).toEqual({
    sessionId: 'abc',
    pid: 42,
    name: 'Sync giá AI',
    isUserNamed: false,
    kind: 'interactive',
    status: 'idle',
    statusSince: 7000,
    startedAt: 1000,
  })
  expect(parseRegistry('{"pid":1,"sessionId":"z"}')).toEqual({
    sessionId: 'z',
    pid: 1,
    name: '',
    isUserNamed: false,
    kind: '',
    status: '',
    statusSince: 0,
    startedAt: 0,
  })
})

test('parseRegistry refuses junk and entries without an id or a pid', () => {
  expect(parseRegistry('nope')).toBeUndefined()
  expect(parseRegistry('{"pid":1}')).toBeUndefined()
  expect(parseRegistry('{"sessionId":"z"}')).toBeUndefined()
  expect(parseRegistry('{"sessionId":"z","pid":"1"}')).toBeUndefined()
})

test('control characters in text from another session never reach the pane', () => {
  const entry = parseRegistry(JSON.stringify({ pid: 1, sessionId: 'z', name: 'a\nb\u001b[31mc', status: 'id\tle' }))
  expect(entry?.name).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/)
  expect(entry?.status).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/)
  const record = parseRecord(JSON.stringify({ v: 1, sessionId: 'z', done: 0, total: 1, current: 'x\ny', updatedAt: 1 }))
  expect(record?.current).toBe('x y')
})

const RESUME_ITEMS = [{ id: '0', label: 'a', status: 'in_progress' as const }]

test('without resume the record keeps exactly the v0.11.0 shape', () => {
  expect(progressRecord('s', RESUME_ITEMS, 5)).toEqual({ v: 1, sessionId: 's', done: 0, total: 1, current: 'a', updatedAt: 5 })
  expect(progressRecord('s', RESUME_ITEMS, 5, EMPTY_RESUME)).toEqual({ v: 1, sessionId: 's', done: 0, total: 1, current: 'a', updatedAt: 5 })
})

test('resume fields are written only when set, permission as waiting', () => {
  const resume = { lastPrompt: 'fix it', reply: 'Done.', next: 'review', asks: true, isAsking: true, askingTool: 'Bash', askingSince: 7, lastTurnAt: 3 }
  expect(progressRecord('s', RESUME_ITEMS, 5, resume)).toEqual({
    v: 1, sessionId: 's', done: 0, total: 1, current: 'a', updatedAt: 5,
    lastPrompt: 'fix it', reply: 'Done.', next: 'review', asks: true, waiting: 'permission', waitingSince: 7, waitingTool: 'Bash', lastTurnAt: 3,
  })
})

test('an old record parses with no resume fields', () => {
  const old = parseRecord(JSON.stringify({ v: 1, sessionId: 's', done: 1, total: 2, current: 'x', updatedAt: 9 }))
  expect(old).toEqual({ v: 1, sessionId: 's', done: 1, total: 2, current: 'x', updatedAt: 9 })
})

test('a bad resume field is dropped, the record and the good fields kept', () => {
  const parsed = parseRecord(JSON.stringify({
    v: 1, sessionId: 's', done: 1, total: 2, current: 'x', updatedAt: 9,
    lastPrompt: 42, reply: 'ok\u001b[2Jdone\nmore', waiting: 'answer', waitingSince: -1, lastTurnAt: 8, next: 'n'.repeat(500),
  }))
  expect(parsed?.lastPrompt).toBeUndefined()
  expect(parsed?.reply).toBe('ok [2Jdone more')
  expect(parsed?.waiting).toBeUndefined()
  expect(parsed?.waitingSince).toBeUndefined()
  expect(parsed?.lastTurnAt).toBe(8)
  expect(parsed?.next?.length).toBe(TEXT_MAX)
  expect(parsed?.done).toBe(1)
})

test('the tool of a permission ask is read back, and only with the ask', () => {
  const parse = (over: Record<string, unknown>) => parseRecord(JSON.stringify({ v: 1, sessionId: 's', done: 1, total: 2, current: 'x', updatedAt: 9, ...over }))
  expect(parse({ waiting: 'permission', waitingSince: 7, waitingTool: 'Ba\nsh' })?.waitingTool).toBe('Ba sh')
  expect(parse({ waiting: 'permission', waitingSince: 7, waitingTool: 5 })?.waitingTool).toBeUndefined()
  expect(parse({ waitingTool: 'Bash' })?.waitingTool).toBeUndefined()
})

test('parseRegistry tells a name the user gave from one Claude Code made up', () => {
  const entry = (nameSource: string) => parseRegistry(JSON.stringify({ pid: 1, sessionId: 'z', name: 'a', nameSource }))
  expect([entry('user')?.isUserNamed, entry('auto')?.isUserNamed]).toEqual([true, false])
})
