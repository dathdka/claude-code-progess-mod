import { expect, test } from 'claude-code/testing'

import type { Resume, SessionRow } from '../types'
import { cardLines, endsWithQuestion, firstLine, firstSentence, waitingLine } from './resume'

const MIN = 60_000
const row = (over: Partial<SessionRow>): SessionRow => ({
  sessionId: 'a', name: 'alpha', status: 'idle', state: 'waiting', statusSince: 0, startedAt: 0, hasProgress: true,
  done: 0, total: 1, current: '', account: '', waitKind: 'answer', waitSince: 0, waitFor: '', ...over,
})
const resume = (over: Partial<Resume>): Resume => ({
  lastPrompt: 'kiểm lại MR', reply: 'Đã sửa.', next: 'chờ lead', asks: false, isAsking: false, askingTool: '', askingSince: 0, lastTurnAt: 0, ...over,
})

test('a question is read from the last non-empty line of the answer', () => {
  expect(endsWithQuestion('Đã sửa.\n\nChọn A hay B?\n')).toBe(true)
  expect(endsWithQuestion('Bạn muốn gì？')).toBe(true)
  expect(endsWithQuestion('Có nên? Đã làm xong.')).toBe(false)
  expect(endsWithQuestion('')).toBe(false)
})

test('firstLine and firstSentence keep one short line', () => {
  expect(firstLine('\n\n  hello\u001b[31m\nworld')).toBe('hello [31m')
  expect(firstSentence('Đã sửa token-first. Sau đó push.')).toBe('Đã sửa token-first.')
  expect(firstSentence('x'.repeat(300)).length).toBe(80)
})

test('the waiting line lists waiting rows longest first with account, kind and age', () => {
  const line = waitingLine([
    row({ name: 'docs-21', account: 'B', waitKind: 'answer', waitSince: -12 * MIN }),
    row({ name: 'build-api', account: 'B', waitKind: 'permission', waitSince: -15 * MIN }),
    row({ name: 'busy', state: 'busy', waitKind: '' }),
  ], 0, 120)
  expect(line).toBe('◆ chờ bạn: B·build-api (quyền, 15m) · B·docs-21 (trả lời, 12m)')
})

test('what does not fit becomes +N, and no waiting row gives an empty line', () => {
  const rows = [1, 2, 3, 4].map(i => row({ sessionId: String(i), name: `session-${i}`, waitSince: -i * MIN }))
  // each item is 23 cells and the prefix 11: two items and ' +2' fill 63 exactly
  const line = waitingLine(rows, 0, 63)
  expect(line.length <= 63).toBe(true)
  expect(line.endsWith(' +2')).toBe(true)
  expect(waitingLine([row({ state: 'busy', waitKind: '' })], 0, 120)).toBe('')
})

test('one very long name is cut to the width, never wrapped', () => {
  const line = waitingLine([row({ name: 'n'.repeat(500) })], 0, 40)
  expect(line.length).toBe(40)
  expect(line.includes('\n')).toBe(false)
})

test('the card appears after the idle delay and not before', () => {
  expect(cardLines(resume({ lastTurnAt: 1 }), 1 + 5 * MIN - 1, 100, 5 * MIN)).toEqual([])
  expect(cardLines(resume({ lastTurnAt: 1 }), 1 + 18 * MIN, 100, 5 * MIN)).toEqual([
    '↩ Bạn hỏi: "kiểm lại MR" · 18m trước',
    '  Claude: "Đã sửa."',
    '  Tiếp theo: chờ lead',
  ])
})

test('no turn yet, a running turn or no prompt hides the card; empty fields drop their line', () => {
  expect(cardLines(resume({ lastTurnAt: 0 }), 99 * MIN, 100, 5 * MIN)).toEqual([])
  expect(cardLines(resume({ lastPrompt: '', lastTurnAt: 1 }), 99 * MIN, 100, 5 * MIN)).toEqual([])
  expect(cardLines(resume({ next: '', reply: '', lastTurnAt: 1 }), 1 + 6 * MIN, 100, 5 * MIN)).toEqual(['↩ Bạn hỏi: "kiểm lại MR" · 6m trước'])
})

test('below 60 columns the card is its first line, cut to the width', () => {
  const lines = cardLines(resume({ lastPrompt: 'p'.repeat(80), lastTurnAt: 1 }), 1 + 6 * MIN, 30, 5 * MIN)
  expect(lines.length).toBe(1)
  expect(lines[0]?.length).toBe(30)
})
