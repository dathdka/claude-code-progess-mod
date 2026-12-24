import { expect, test } from 'claude-code/testing'

import type { Item, Plan, TaskStatus } from '../types'
import { FALLS_MS, FOE_MS, barAt, foeCount, groupsOf, nextFoe } from './foe'

const item = (parent: string, status: TaskStatus): Item => ({ id: 'x', label: 'x', status, parent })
const group = (key: string, done: number, total: number, isCurrent = false) => ({ key, name: key, done, total, isCurrent })
const PLAN: Plan = { title: 'P', phases: [true, false].map((isDone, i) => ({ name: `Phase ${i}`, tasks: [{ name: 't', number: 1, done: 0, total: 1, isDone }] })) }

test('the phases are the parents of the list, the one with the running task being the foe', () => {
  const items = [item('A', 'pending'), item('B', 'in_progress'), item('B', 'completed')]
  expect(groupsOf(items, PLAN)).toEqual([group('A', 0, 1), group('B', 1, 2, true)])
})

test('without two parents the phases of the plan count, and one phase is no foe', () => {
  expect(groupsOf([item('A', 'pending')], PLAN)).toEqual([{ ...group('0:Phase 0', 1, 1), name: 'Phase 0' }, { ...group('1:Phase 1', 0, 1, true), name: 'Phase 1' }])
  expect(groupsOf([item('A', 'pending')], null)).toEqual([])
  expect(groupsOf([], { ...PLAN, phases: PLAN.phases.slice(0, 1) })).toEqual([])
})

test('a hit keeps what was there before it, and nothing new leaves the foe alone', () => {
  const foe = nextFoe(null, [group('A', 1, 4, true), group('B', 0, 2)], 100)
  expect(foe).toEqual({ key: 'A', name: 'A', done: 1, total: 4, before: 4, at: 100 })
  const hit = nextFoe(foe, [group('A', 2, 4, true), group('B', 0, 2)], 200)
  expect(hit).toEqual({ key: 'A', name: 'A', done: 2, total: 4, before: 1, at: 200 })
  expect(nextFoe(hit, [group('A', 2, 4, true), group('B', 0, 2)], 300)).toBe(hit)
})

test('a beaten foe stays for a while, then the next one comes, and none after the last', () => {
  const dead = nextFoe({ key: 'A', name: 'A', done: 1, total: 2, before: 0, at: 0 }, [group('A', 2, 2), group('B', 0, 2, true)], 1000)
  expect(foeCount(dead!)).toBe('đã gục')
  expect(nextFoe(dead, [group('A', 2, 2), group('B', 0, 2, true)], 1000 + FALLS_MS - 1)).toBe(dead)
  expect(nextFoe(dead, [group('A', 2, 2), group('B', 0, 2, true)], 1000 + FALLS_MS)?.key).toBe('B')
  expect(nextFoe(dead, [group('A', 2, 2), group('B', 2, 2)], 1000 + FALLS_MS)).toBe(null)
  expect(nextFoe(dead, [], 1001)).toBe(null)
})

test('the bar drops at once, its trail follows, and a new foe fills up', () => {
  const hit = { key: 'A', name: 'A', done: 2, total: 4, before: 1, at: 0 }
  expect(barAt(hit, 50)).toEqual({ health: 0.5, trail: 0.75, flash: 1 })
  expect(barAt(hit, 500)).toEqual({ health: 0.5, trail: 0.75, flash: 0 })
  expect(barAt(hit, FOE_MS)).toEqual({ health: 0.5, trail: 0.5, flash: 0 })
  expect(barAt(hit, 50, false)).toEqual({ health: 0.5, trail: 0.5, flash: 0 })
  const fresh = { ...hit, before: 4 }
  expect(barAt(fresh, 0).health).toBe(0)
  expect(barAt(fresh, 300).health < 0.5).toBe(true)
  expect(barAt(fresh, 1000).health).toBe(0.5)
})
