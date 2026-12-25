import { expect, test } from 'claude-code/testing'

import type { Item, TaskStatus } from '../types'
import { taskListLines } from './tasklist'

const item = (n: number, status: TaskStatus): Item => ({ id: String(n), label: `việc ${n}`, status })
/** `total` items: the first `done` are completed and the next one is in progress. */
const list = (done: number, total: number): Item[] => Array.from({ length: total }, (_, i) => item(i + 1, i < done ? 'completed' : i === done ? 'in_progress' : 'pending'))
const texts = (items: Item[], rows: number, width = 40) => taskListLines(items, rows, width).map(l => l.text)

test('every task keeps its own row and its place in the list', () => {
  const lines = taskListLines(list(2, 4), 10, 40)
  expect(lines.map(l => l.text)).toEqual(['✓ việc 1', '✓ việc 2', '● việc 3', '○ việc 4'])
  expect(lines.map(l => l.tone)).toEqual(['dim', 'dim', 'lamp', 'text'])
  expect(lines.map(l => l.isBold)).toEqual([false, false, true, false])
})

test('a list longer than its rows scrolls to the running task and counts what is out of view', () => {
  expect(texts(list(10, 20), 6)).toEqual(['  ↑ 9 mục', '✓ việc 10', '● việc 11', '○ việc 12', '○ việc 13', '  ↓ 7 mục'])
  expect(texts(list(0, 20), 4)).toEqual(['● việc 1', '○ việc 2', '○ việc 3', '  ↓ 17 mục'])
  for (let done = 0; done < 20; done += 1) for (const rows of [1, 2, 3, 7]) expect(texts(list(done, 20), rows).some(t => t.startsWith('●'))).toBe(true)
})

test('without a running task the next pending one stays in view, and a finished list shows its end', () => {
  const waiting = list(10, 20).map(i => (i.status === 'in_progress' ? { ...i, status: 'pending' as const } : i))
  expect(texts(waiting, 5)).toContain('○ việc 11')
  expect(texts(list(20, 20), 4).at(-1)).toBe('✓ việc 20')
})

test('a long name is cut to the width', () => {
  expect(texts([{ id: '1', label: 'x'.repeat(80), status: 'pending' }], 3, 20)).toEqual([`○ ${'x'.repeat(17)}…`])
})

const child = (id: string, parent: string, status: TaskStatus): Item => ({ id, label: id, status, parent })
const GROUPED: Item[] = [child('a1', 'Memory', 'completed'), child('a2', 'Memory', 'completed'), child('b1', 'Pane', 'completed'), child('b2', 'Pane', 'in_progress'), item(9, 'pending'), child('c1', 'Docs', 'pending')]

test('tasks with a parent stand under it, a finished parent folds to one line with its count', () => {
  expect(texts(GROUPED, 20, 20)).toEqual([
    '✓ Memory       2 / 2',
    '● Pane         1 / 2',
    '  ✓ b1',
    '  ● b2',
    '○ việc 9',
    '○ Docs         0 / 1',
    '  ○ c1',
  ])
  const tones = taskListLines(GROUPED, 20, 20).map(l => l.tone)
  expect(tones).toEqual(['dim', 'text', 'dim', 'lamp', 'text', 'text', 'text'])
})

test('tasks of one parent stand together where the first of them is, also when others lie between', () => {
  const mixed = [child('a1', 'A', 'pending'), item(1, 'pending'), child('a2', 'A', 'pending')]
  expect(texts(mixed, 20, 20)).toEqual(['○ A            0 / 2', '  ○ a1', '  ○ a2', '○ việc 1'])
})

test('a parent with work done and none running is not shown as untouched work', () => {
  expect(texts([child('a1', 'A', 'completed'), child('a2', 'A', 'pending')], 20, 20)[0]).toBe('○ A            1 / 2')
})

test('a grouped list longer than its rows keeps the running task in view', () => {
  for (const rows of [1, 2, 3, 4, 5]) expect(texts(GROUPED, rows, 20)).toContain('  ● b2')
})

test('with only the open ones what is done is left out, a parent with work left keeps its count, and a finished list says so', () => {
  const open = (items: Item[]) => taskListLines(items, 20, 20, true).map(l => l.text)
  expect(open(list(2, 4))).toEqual(['● việc 3', '○ việc 4'])
  expect(open(GROUPED)[0]).toBe('● Pane         1 / 2')
  expect(open(list(4, 4))).toEqual(['Đã xong hết.'])
  expect(open([])).toEqual([])
})
