import { expect, test } from 'claude-code/testing'

import type { SessionRow } from '../types'
import { parseTell, resolveTarget } from './overview'
import { isFreeBox, tellPrefix } from './tell'

const row = (sessionId: string, name: string): SessionRow => ({
  sessionId, name, status: 'idle', state: 'waiting', statusSince: 0, startedAt: 0, hasProgress: true, done: 0, total: 0, current: '', account: '', waitKind: 'answer', waitSince: 0, waitFor: '',
})
const ROWS = [row('aaaa1111-1', 'Fix the order API'), row('bbbb2222-2', 'Fix the order page'), row('cccc3333-3', 'Docs'), row('dddd4444-4', 'Docs'), row('eeee5555-5', 'The "big" one')]

test('the filled command reaches the pressed session with exactly the message typed after it', () => {
  for (const target of ROWS) {
    const typed = `${tellPrefix(target, ROWS)}ok, push it "now"`
    const tell = parseTell(typed.replace('/task-progress-tell ', ''))
    expect(tell?.text).toBe('ok, push it "now"')
    expect(resolveTarget(ROWS, tell?.query ?? '')).toEqual({ row: target })
  }
})

test('the name is quoted, and the id stands in for a name that is shared or holds a quote', () => {
  expect(ROWS.map(r => tellPrefix(r, ROWS))).toEqual([
    '/task-progress-tell "Fix the order API" ',
    '/task-progress-tell "Fix the order page" ',
    '/task-progress-tell cccc3333 ',
    '/task-progress-tell dddd4444 ',
    '/task-progress-tell eeee5555 ',
  ])
})

test('a quoted name without a message is no message, and an open quote is a plain word', () => {
  expect(parseTell('"Fix the order API"')).toBeUndefined()
  expect(parseTell('"Fix the order API" ')).toBeUndefined()
  expect(parseTell('"Fix it')).toEqual({ query: '"Fix', text: 'it' })
})

test('only an empty box or an untouched fill may be written over', () => {
  expect(['', '  ', '/task-progress-tell "Fix the order API" ', '/task-progress-tell cccc3333 '].map(isFreeBox)).toEqual([true, true, true, true])
  expect(['hello', '/task-progress-tell cccc3333 ok', '/task-progress-tell "Fix the order API" ok', '/usage'].map(isFreeBox)).toEqual([false, false, false, false])
})
