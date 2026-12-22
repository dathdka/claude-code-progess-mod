import { expect, test } from 'claude-code/testing'

import type { Item, TaskStatus } from '../types'
import { taskListLines } from './tasklist'

const item = (n: number, status: TaskStatus): Item => ({ id: String(n), label: `việc ${n}`, status })
/** `total` items: the first `done` are completed and the next one is in progress. */
const list = (done: number, total: number): Item[] => Array.from({ length: total }, (_, i) => item(i + 1, i < done ? 'completed' : i === done ? 'in_progress' : 'pending'))
const texts = (items: Item[], rows: number, width = 40) => taskListLines(items, rows, width).map(l => l.text)

test('every task keeps its own row and its place in the list', () => {
  const lines = taskListLines(list(2, 4), 10, 40)
  expect(lines.map(l => l.text)).toEqual(['✓ việc 1', '✓ việc 2', '● việc 3', '  việc 4'])
  expect(lines.map(l => l.tone)).toEqual(['dim', 'dim', 'lamp', 'text'])
  expect(lines.map(l => l.isBold)).toEqual([false, false, true, false])
})

test('a list longer than its rows scrolls to the running task and counts what is out of view', () => {
  expect(texts(list(10, 20), 6)).toEqual(['  ↑ 9 mục', '✓ việc 10', '● việc 11', '  việc 12', '  việc 13', '  ↓ 7 mục'])
  expect(texts(list(0, 20), 4)).toEqual(['● việc 1', '  việc 2', '  việc 3', '  ↓ 17 mục'])
  for (let done = 0; done < 20; done += 1) for (const rows of [1, 2, 3, 7]) expect(texts(list(done, 20), rows).some(t => t.startsWith('●'))).toBe(true)
})

test('without a running task the next pending one stays in view, and a finished list shows its end', () => {
  const waiting = list(10, 20).map(i => (i.status === 'in_progress' ? { ...i, status: 'pending' as const } : i))
  expect(texts(waiting, 5)).toContain('  việc 11')
  expect(texts(list(20, 20), 4).at(-1)).toBe('✓ việc 20')
})

test('a long name is cut to the width', () => {
  expect(texts([{ id: '1', label: 'x'.repeat(80), status: 'pending' }], 3, 20)).toEqual([`  ${'x'.repeat(17)}…`])
})
