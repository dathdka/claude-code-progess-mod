import { expect, test } from 'claude-code/testing'

import type { Plan } from '../types'
import { FOCUS_RETURN_MS, phaseNumber, planLines, shownFocus, taskLines } from './planview'

const task = (n: number, isDone: boolean, done = 0, total = 3) => ({ name: `Task ${n}: name ${n}`, number: n, done, total, isDone })
/** Five phases of fifteen tasks; `finished` tasks of the whole plan are done, from the top. */
const big = (finished: number): Plan => ({
  title: 'Big',
  phases: Array.from({ length: 5 }, (_, p) => ({
    name: `Phase ${p + 1}`,
    tasks: Array.from({ length: 15 }, (__, t) => task(p * 15 + t + 1, p * 15 + t < finished)),
  })),
})
const texts = (lines: ReturnType<typeof taskLines>) => lines.map(l => l.text)

test('phases are numbered with circled digits up to twelve, then plainly', () => {
  expect(phaseNumber(0)).toBe('①')
  expect(phaseNumber(11)).toBe('⑫')
  expect(phaseNumber(12)).toBe('13')
})

test('the focused phase opens in place: its tasks follow its own row, indented, with counts at the right edge', () => {
  const lines = planLines(big(41), 2, 2, 12, 40)
  expect(texts(lines)).toEqual([
    '✓ Phase 1                        15 / 15',
    '✓ Phase 2                        15 / 15',
    '● Phase 3                        11 / 15',
    '    ✓ 10 việc đã xong',
    '    ✓ Task 41: name 41',
    '    ● Task 42: name 42             0 / 3',
    '    ○ Task 43: name 43',
    '    ○ Task 44: name 44',
    '    ○ Task 45: name 45',
    '○ Phase 4                         0 / 15',
    '○ Phase 5                         0 / 15',
  ])
  expect(lines[0]?.tone).toBe('dim')
  expect(lines[2]).toEqual({ text: '● Phase 3                        11 / 15', tone: 'lamp', isBold: true, phase: 2 })
  expect(lines[3]?.phase).toBeUndefined()
  expect(lines.at(-1)?.phase).toBe(4)
})

test('with the focus elsewhere the current phase keeps the dot', () => {
  const lines = planLines(big(41), 4, 2, 12, 40)
  expect(lines.find(l => l.phase === 2)?.text).toMatch(/^● Phase 3/)
  expect(lines.find(l => l.phase === 4)).toEqual({ text: '○ Phase 5                         0 / 15', tone: 'text', isBold: true, phase: 4 })
})

test('the outline never takes more rows or columns than it has, keeps the focused phase, and one row still shows it', () => {
  const plan: Plan = { title: 'Many', phases: Array.from({ length: 14 }, (_, p) => ({ name: `P${p + 1} ${'x'.repeat(60)}`, tasks: [task(p * 2 + 1, p < 3), task(p * 2 + 2, false)] })) }
  for (const rows of [1, 2, 3, 5, 8, 12, 20]) {
    for (const focus of [0, 6, 13]) {
      const lines = planLines(plan, focus, 3, rows, 32)
      expect(lines.length).toBeLessThanOrEqual(rows)
      expect(lines.some(l => l.phase === focus)).toBe(true)
      expect(lines.every(l => l.text.length <= 32)).toBe(true)
    }
  }
})

test('a plan of one phase named like the plan shows its tasks alone', () => {
  const plan: Plan = { title: 'Alpha', phases: [{ name: 'Alpha', tasks: [task(1, true), task(2, false, 0, 1)] }] }
  expect(texts(planLines(plan, 0, 0, 10, 40))).toEqual(['✓ Task 1: name 1', '● Task 2: name 2'])
})

test('the focused current phase collapses finished tasks, marks the current one, shows the next and counts the rest', () => {
  const lines = texts(taskLines(big(40), 2, 6, 60))
  expect(lines).toEqual(['✓ 9 việc đã xong', '✓ Task 40: name 40', '● Task 41: name 41                                     0 / 3', '○ Task 42: name 42', '○ Task 43: name 43', '  ↓ 2 mục'])
})

test('with room for all tasks nothing is hidden, a phase not started shows from its first task', () => {
  expect(texts(taskLines(big(0), 3, 20, 60)).length).toBe(15)
  const lines = texts(taskLines(big(0), 3, 4, 60))
  expect(lines).toEqual(['● Task 46: name 46                                     0 / 3', '○ Task 47: name 47', '○ Task 48: name 48', '  ↓ 12 mục'])
})

test('a finished phase reads as one line, a single finished task is not collapsed', () => {
  expect(texts(taskLines(big(15), 0, 5, 60))).toEqual(['✓ cả 15 việc đã xong'])
  const lines = texts(taskLines(big(1), 0, 5, 60))
  expect(lines[0]).toBe('✓ Task 1: name 1')
  expect(lines[1]).toMatch(/^● Task 2/)
})

test('a tiny budget keeps the current task and drops the collapsed head first', () => {
  const lines = texts(taskLines(big(40), 2, 1, 60))
  expect(lines).toEqual(['● Task 41: name 41                                     0 / 3'])
  expect(texts(taskLines(big(40), 2, 2, 60))).toEqual(['✓ Task 40: name 40', '● Task 41: name 41                                     0 / 3'])
})

test('long task names are cut to the width', () => {
  const plan: Plan = { title: 'T', phases: [{ name: 'P', tasks: [{ name: 'x'.repeat(80), number: null, done: 0, total: 1, isDone: false }] }] }
  expect((taskLines(plan, 0, 3, 30)[0]?.text.length ?? 99) <= 30).toBe(true)
})

test('the focus follows the current phase until a press, and returns to it after a minute', () => {
  const T = 1_700_000_000_000
  expect(shownFocus(null, 0, T, 2, 5)).toBe(2)
  expect(shownFocus(4, T, T + 1000, 2, 5)).toBe(4)
  expect(shownFocus(4, T, T + FOCUS_RETURN_MS, 2, 5)).toBe(4)
  expect(shownFocus(4, T, T + FOCUS_RETURN_MS + 1, 2, 5)).toBe(2)
  expect(shownFocus(9, T, T + 1000, 2, 5)).toBe(4)
  expect(shownFocus(-3, T, T + 1000, 2, 5)).toBe(0)
  expect(shownFocus(null, 0, T, 7, 5)).toBe(4)
})
