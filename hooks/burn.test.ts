import { expect, test } from 'claude-code/testing'

import { leavesFor, spentOf, withSpent } from './burn'
import type { Spent } from './burn'

const after = (steps: ReadonlyArray<readonly [number, number]>): Spent[] => steps.reduce<Spent[]>((all, [seconds, usd]) => withSpent(all, { at: seconds * 1000, usd }), [])

test('the cost is read from the usage, and only a number counts', () => {
  expect(spentOf({ cost: { usd: 1.5 } })).toBe(1.5)
  for (const usage of [{}, { cost: null }, { cost: { usd: 'x' } }, undefined, null]) expect(spentOf(usage)).toBe(undefined)
})

test('leaves fall by what the last minute cost', () => {
  expect(leavesFor([])).toBe(0)
  expect(leavesFor(after([[0, 5]]))).toBe(0)
  expect(leavesFor(after([[0, 5], [5, 5.1]]))).toBe(1)
  expect(leavesFor(after([[0, 5], [30, 5.4]]))).toBe(2)
  expect(leavesFor(after([[0, 5], [30, 6.5]]))).toBe(3)
})

test('a minute without cost stills the tree', () => {
  expect(leavesFor(after([[0, 5], [5, 7], [30, 7]]))).toBe(3)
  expect(leavesFor(after([[0, 5], [5, 7], [30, 7], [66, 7]]))).toBe(0)
})

test('a cost that fell starts the count anew', () => {
  expect(after([[0, 9], [5, 0.2]])).toEqual([{ at: 5000, usd: 0.2 }])
})
