import { expect, test } from 'claude-code/testing'

import { COLORS, barParts, columns, truncate, withCount } from './style'

test('truncate keeps short text and ellipsizes long text to the width', () => {
  expect(truncate('abc', 5)).toBe('abc')
  expect(truncate('abcdef', 4)).toBe('abc…')
  expect(truncate('abcdef', 6)).toBe('abcdef')
  expect(truncate('abcdef', 1)).toBe('a')
})

test('bar fills in proportion and always spans the width', () => {
  expect(barParts(0, 10)).toEqual({ filled: '', rest: '━━━━━━━━━━' })
  expect(barParts(50, 10)).toEqual({ filled: '━━━━━', rest: '━━━━━' })
  expect(barParts(100, 10)).toEqual({ filled: '━━━━━━━━━━', rest: '' })
  expect(barParts(150, 4).filled.length + barParts(150, 4).rest.length).toBe(4)
})

const joined = (c: ReturnType<typeof columns>) => c.left + c.middle + c.right

test('three columns always fill the width, the right one ends at the edge', () => {
  expect(columns('alpha', 'busy', '3 / 6', 56)).toEqual({ left: 'alpha'.padEnd(18), middle: 'busy'.padEnd(31), right: '  3 / 6' })
  for (const width of [20, 30, 41, 56, 92]) expect(joined(columns('a-long-session-name-here', 'a long description of the work', '3 / 6', width)).length).toBe(width)
})

test('without a right text the middle column takes its room, and a tiny width never overflows', () => {
  expect(joined(columns('alpha', 'chờ bạn 4m', '', 40))).toBe(`${'alpha'.padEnd(13)}${'chờ bạn 4m'.padEnd(27)}`)
  for (const width of [0, 1, 3, 8, 12]) expect(joined(columns('alpha', 'busy', '3 / 6', width)).length).toBeLessThanOrEqual(width)
})

test('a row with a count cuts the text, never the count', () => {
  expect(withCount('  Phase 1', '2 / 9', 20)).toBe('  Phase 1      2 / 9')
  expect(withCount('  A very long phase name', '2 / 9', 20)).toBe('  A very lon…  2 / 9')
  expect(withCount('  Phase 1', '', 20)).toBe('  Phase 1')
})

const luminance = (hex: string): number => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map(i => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255

    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })

  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

test('every text colour keeps a 4.5 contrast on the card', () => {
  for (const color of [COLORS.text, COLORS.muted, COLORS.dim, COLORS.lamp, COLORS.warn]) {
    expect((luminance(color) + 0.05) / (luminance(COLORS.card) + 0.05)).toBeGreaterThanOrEqual(4.5)
  }
})
