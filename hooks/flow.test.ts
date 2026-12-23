import { expect, test } from 'claude-code/testing'

import type { Board, FlowTask } from '../types'
import { LANDED, flowLines, flowNote, nextOpen, openingLines, parseBoard, taskName } from './flow'
import type { FlowLine } from './flow'

const NOW = 1_700_000_000_000
const DAY = 86_400_000
const WIDTH = 56

const task = (key: string, change: Partial<FlowTask> = {}): FlowTask => ({
  key, name: key, title: `Title of ${key}`, tag: '', step: 3, group: 'you', since: NOW - DAY, status: 'On test, not in master', isStuck: false,
  trail: [{ name: 'Work', state: 'done', text: 'api', when: '01/12' }, { name: 'Check', state: 'now', text: '', when: '' }, { name: 'Release', state: 'todo', text: '', when: '' }],
  notes: [], links: ['https://git.example/1'], prompt: `Next step of ${key}`, branches: [`dev-${key}`], ...change,
})
const board = (tasks: FlowTask[], change: Partial<Board> = {}): Board => ({ at: NOW - 60_000, problem: '', tasks, todo: 0, done: 0, newsSince: '', news: [], built: [], ...change })
const textOf = (line: FlowLine): string => line.cells.map(c => c.text).join('') + (line.buttons ?? []).map(b => `[${b.label}]`).join('')
const texts = (lines: readonly FlowLine[]): string[] => lines.map(textOf)

test('the script output becomes a board; anything else is no board', () => {
  const raw = { v: 1, at: 5, problem: '', counts: { todo: 1, done: 2 }, news: { since: 'since 17:00', items: [{ title: 'A', text: 'merged', when: '09:00' }] }, tasks: [{ ...task('a'), issue: 'T-1' }] }
  const parsed = parseBoard(JSON.stringify(raw))
  expect(parsed?.tasks[0]).toEqual(task('a', { tag: 'T-1' }))
  expect([parsed?.todo, parsed?.done, parsed?.newsSince, parsed?.news.length]).toEqual([1, 2, 'since 17:00', 1])
  for (const bad of ['', '[]', '{"v":2}', '{"v":1,"at":0,"tasks":3}']) expect(parseBoard(bad)).toBeUndefined()
})

test('the tasks that reached production come along, those with an unsafe key or link do not', () => {
  const built = [{ key: 'a', title: 'A\u001b[31m', at: 7, link: 'https://git.example/1' }, { key: '--x', title: 'X', at: 1, link: '' }, { key: 'b', at: 'soon', link: 'file:///etc' }]
  expect(parseBoard(JSON.stringify({ v: 1, at: 5, tasks: [], built }))?.built).toEqual([{ key: 'a', title: 'A [31m', at: 7, link: 'https://git.example/1' }, { key: 'b', title: 'b', at: 0, link: '' }])
  expect(parseBoard(JSON.stringify({ v: 1, at: 5, tasks: [] }))?.built).toEqual([])
})

test('a task with an unsafe key is left out, control characters and links that are no web address too', () => {
  const raw = (change: object) => JSON.stringify({ v: 1, at: 5, tasks: [{ ...task('a'), ...change }] })
  expect(parseBoard(raw({ key: '--done' }))?.tasks).toEqual([])
  expect(parseBoard(raw({ title: 'a\u001b[31m\nb' }))?.tasks[0]?.title).toBe('a [31m b')
  expect(parseBoard(raw({ links: ['javascript:x', 'https://git.example/2'] }))?.tasks[0]?.links).toEqual(['https://git.example/2'])
  expect(parseBoard(raw({ prompt: 'one\n/clear' }))?.tasks[0]?.prompt).toBe('one /clear')
})

test('the tasks stand under whose turn it is, each with its steps and what it waits for', () => {
  const rows = texts(flowLines(board([task('a'), task('b', { group: 'other', step: 2, status: 'Waits for a merge' })], { todo: 1, done: 4 }), '', NOW, WIDTH))
  expect(rows[0]).toMatch(/^Cần bạn ─+ 1$/)
  expect(rows[1]).toMatch(/^Title of a +1 ngày$/)
  expect(rows[2]).toBe('━━ ━━ ━━  On test, not in master')
  expect(rows.some(r => /^Chờ người khác ─+ 1$/.test(r))).toBe(true)
  expect(rows[rows.length - 1]).toMatch(/^Chưa bắt đầu 1 +Xong 14 ngày qua 4$/)
  expect(Math.max(...rows.map(r => r.length))).toBeLessThanOrEqual(WIDTH)
})

test('the step the task is at is the one lit piece of its track', () => {
  const tones = (change: Partial<FlowTask>) => flowLines(board([task('a', change)]), '', NOW, WIDTH)[2]?.cells.filter(c => c.text.trim() === '━━').map(c => c.tone)
  const step = (state: 'done' | 'now' | 'todo' | 'skipped') => ({ name: state, state, text: '', when: '' })
  expect(tones({ trail: [step('skipped'), step('done'), step('done'), step('now'), step('todo'), step('todo')] })).toEqual(['track', 'muted', 'muted', 'lamp', 'track', 'track'])
  // a script that lists no steps still tells how far the task is
  expect(tones({ step: 3, trail: [] })).toEqual(['muted', 'muted', 'lamp', 'track', 'track'])
})

test('a stuck task shows its age as a warning, a task without a date its tag', () => {
  const lines = flowLines(board([task('a', { isStuck: true, since: NOW - 11 * DAY }), task('T-9', { since: 0, tag: 'T-9' })]), '', NOW, WIDTH)
  expect(lines[1]?.cells.find(c => c.text.includes('11 ngày'))?.tone).toBe('warn')
  expect(texts(lines).some(r => r.endsWith('T-9'))).toBe(true)
})

test('an open task shows every step, its notes and its buttons', () => {
  const lines = flowLines(board([task('a', { notes: ['!7 is still open'] })]), 'a', NOW, WIDTH)
  const rows = texts(lines)
  expect(rows[2]).toMatch(/^ {2}✓ Work +api +01\/12$/)
  expect(rows[3]).toMatch(/^ {2}● Check/)
  expect(rows[4]).toMatch(/^ {2}○ Release/)
  expect(rows[5]).toBe('  !7 is still open')
  expect(lines.find(l => l.buttons)?.buttons?.map(b => b.act)).toEqual(['fill', 'copy', 'done'])
})

test('a task without links has no copy button, and one just marked done offers to undo', () => {
  const buttons = (t: FlowTask) => flowLines(board([t]), t.key, NOW, WIDTH).find(l => l.buttons)?.buttons?.map(b => b.act)
  expect(buttons(task('a', { links: [] }))).toEqual(['fill', 'done'])
  expect(buttons(task('a', { group: 'done' }))).toEqual(['undo'])
})

test('opening a task moves no row above it, and leaves the rows after it in their order', () => {
  const b = board(Array.from({ length: 8 }, (_, i) => task(`t${i}`)))
  const closed = texts(flowLines(b, '', NOW, WIDTH))
  const open = texts(flowLines(b, 't4', NOW, WIDTH))
  const at = closed.findIndex(r => r.startsWith('Title of t4'))
  expect(open.slice(0, at + 1)).toEqual(closed.slice(0, at + 1))
  expect(open.slice(open.findIndex(r => r.startsWith('Title of t5')))).toEqual(closed.slice(closed.findIndex(r => r.startsWith('Title of t5'))))
})

test('a blank row parts one task from the next, and every task is there', () => {
  const rows = texts(flowLines(board(Array.from({ length: 30 }, (_, i) => task(`t${i}`))), '', NOW, WIDTH))
  expect(rows.filter(r => r.startsWith('Title of'))).toHaveLength(30)
  expect(rows.every((r, i) => i < 2 || !r.startsWith('Title of') || rows[i - 1] === ' ')).toBe(true)
})

test('the tasks whose code has landed are one folded row that a press unfolds', () => {
  const b = board([task('a'), task('b', { group: 'landed', step: 5 }), task('c', { group: 'landed', step: 5 })])
  const folded = flowLines(b, '', NOW, WIDTH)
  expect(texts(folded).some(r => /^Đã vào master ─+ 2 ▸$/.test(r))).toBe(true)
  expect(folded.find(l => textOf(l).startsWith('Đã vào master'))?.press).toBe(LANDED)
  expect(texts(folded).some(r => /Title of [bc]/.test(r))).toBe(false)
  const open = texts(flowLines(b, LANDED, NOW, WIDTH))
  expect(open.filter(r => /Title of [bc]/.test(r))).toHaveLength(2)
  expect(open.some(r => /^Đã vào master ─+ 2 ▾$/.test(r))).toBe(true)
  expect(flowNote(b, NOW).text).toMatch(/^1 việc/)
})

test('a press opens and closes a task; a landed one closes back to its unfolded group', () => {
  const b = board([task('a'), task('b', { group: 'landed' })])
  expect([nextOpen(b, '', 'a'), nextOpen(b, 'a', 'a'), nextOpen(b, 'a', LANDED)]).toEqual(['a', '', LANDED])
  expect([nextOpen(b, LANDED, 'b'), nextOpen(b, 'b', 'b'), nextOpen(b, 'b', LANDED), nextOpen(b, LANDED, LANDED)]).toEqual(['b', LANDED, '', ''])
})

test('an empty board says so', () => {
  expect(texts(flowLines(board([]), '', NOW, WIDTH))[0]).toBe('Không có việc nào đang mở.')
  expect(texts(flowLines(null, '', NOW, WIDTH))[0]).toBe('Đang đọc branch và MR…')
})

test('the note counts the open tasks and tells the age, or the problem', () => {
  expect(flowNote(board([task('a'), task('b', { group: 'done' })]), NOW)).toEqual({ text: '1 việc, cập nhật 1m trước', isWarning: false })
  expect(flowNote(board([], { problem: 'no broker' }), NOW)).toEqual({ text: 'no broker', isWarning: true })
})

test('the opening shows the news and the stuck tasks, and nothing when there is neither', () => {
  const lines = openingLines(board([task('a', { isStuck: true })], { news: [{ title: 'B', text: 'merged into master', when: '17:24' }] }), NOW, WIDTH)
  const rows = texts(lines)
  expect(rows[0]).toMatch(/^Tin mới ─+ 1$/)
  expect(rows[1]).toMatch(/^B +17:24$/)
  expect(rows[2]).toBe('  merged into master')
  expect(rows.some(r => /^Đang kẹt ─+ 1$/.test(r))).toBe(true)
  expect(lines.find(l => textOf(l).startsWith('Title of a'))?.press).toBe('a')
  expect(openingLines(board([task('a')]), NOW, WIDTH)).toEqual([])
})

test('a session is named after the task whose branch it edits, unless the user named it', () => {
  const b = board([task('a', { name: 'T-1 a' }), task('b')])
  const own = (name: string, isUserNamed: boolean, last = '') => ({ name, isUserNamed, last })
  expect(taskName(b, ['dev-a'], own('Some topic', false))).toBe('T-1 a')
  expect(taskName(b, ['dev-a'], own('My name', true))).toBeUndefined()
  expect(taskName(b, ['feat/other'], own('Some topic', false))).toBeUndefined()
  expect(taskName(null, ['dev-a'], own('Some topic', false))).toBeUndefined()
  // named by the mod before: it stays while that task is still edited, and moves on with the work
  expect(taskName(b, ['dev-b', 'dev-a'], own('T-1 a', true, 'T-1 a'))).toBeUndefined()
  expect(taskName(b, ['dev-b'], own('T-1 a', true, 'T-1 a'))).toBe('b')
})
