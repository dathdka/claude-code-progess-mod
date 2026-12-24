import { expect, test } from 'claude-code/testing'

import type { Item } from '../types'
import { showsFor } from './moments'
import type { Due } from './show'
import { SHOW_WAIT_MS, knownShow, nextDue, withDue } from './show'

const due = (kind: Due['kind'], from = 0, to = 0, foundAt = 0): Due => ({ kind, from, to, title: '', foundAt })
const item = (label: string, isDone: boolean, parent?: string): Item => ({ id: label, label, status: isDone ? 'completed' : 'pending', ...(parent === undefined ? {} : { parent }) })
const seen = (done: string[], total: number, groups: Parameters<typeof showsFor>[2] = []) => ({ done: new Set(done.map(d => `/${d}`)), total, groups })
const kinds = (list: readonly Due[]) => list.map(d => d.kind)

test('rays that wait become one over all their windows', () => {
  expect(withDue([due('ray', 2, 4)], due('ray', 4, 7))).toEqual([due('ray', 2, 7)])
})

test('an awakening takes the place of the ray and the title that wait, whichever came first', () => {
  expect(kinds(withDue([due('ray'), due('felled'), due('fireworks')], due('awaken')))).toEqual(['fireworks', 'awaken'])
  expect(kinds(withDue([due('awaken')], due('ray')))).toEqual(['awaken'])
})

test('shows play in order, and one that waited over an hour is dropped', () => {
  const { due: first, rest } = nextDue([due('fireworks'), due('felled'), due('ray')], 10)
  expect(first?.kind).toBe('ray')
  expect(kinds(rest)).toEqual(['fireworks', 'felled'])
  expect(nextDue([due('ray')], SHOW_WAIT_MS)).toEqual({ due: undefined, rest: [] })
})

test('a show kept by an older version counts as fireworks', () => {
  expect(knownShow({ at: 5, seed: 1 } as never)).toEqual({ kind: 'fireworks', at: 5, seed: 1, from: 0, to: 0 })
  expect(knownShow(null)).toBe(null)
})

test('a task newly done sends a ray to the windows it lights', () => {
  const items = [item('a', true), item('b', true), item('c', false), item('d', false)]
  expect(showsFor(seen(['a'], 4), items, [], 9)).toEqual([due('ray', 4, 8, 9)])
  expect(showsFor(seen(['a', 'b'], 4), items, [], 9)).toEqual([])
})

test('in a long list a task that lights no window still gets its ray', () => {
  const items = Array.from({ length: 40 }, (_, i) => item(`t${i}`, i < 1))
  expect(showsFor(seen([], 40), items, [], 0)).toEqual([due('ray', 0, 0)])
})

test('the last task of a list wakes the tree, but not that of a list of two', () => {
  const list = (n: number) => Array.from({ length: n }, (_, i) => item(`t${i}`, true))
  expect(kinds(showsFor(seen(['t0', 't1'], 3), list(3), [], 0))).toEqual(['awaken'])
  expect(kinds(showsFor(seen(['t0'], 2), list(2), [], 0))).toEqual(['ray'])
})

test('a phase of two tasks or more falls with a title, one that was beaten before or has one task does not', () => {
  const group = (key: string, done: number, total: number) => ({ key, name: key, done, total, isCurrent: false })
  const items = [item('a', true), item('b', true), item('c', false)]
  const shows = (before: number, now: number, total: number) => kinds(showsFor(seen(['a'], 3, [group('A', before, total)]), items, [group('A', now, total), group('B', 0, 1)], 0))
  expect(shows(1, 2, 2)).toEqual(['ray', 'felled'])
  expect(shows(2, 2, 2)).toEqual(['ray'])
  expect(shows(0, 1, 1)).toEqual(['ray'])
})
