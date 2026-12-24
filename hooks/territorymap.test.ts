import { expect, test } from 'claude-code/testing'

import { cellWidth, fitCells, mapRows } from './territorymap'
import type { MapRow } from './territorymap'

const NOW = 1_700_000_000_000
const ROOT = '/work/shop-api'
const edit = (path: string, count = 1, at = NOW) => ({ path: `${ROOT}/${path}`, at, count })
const textOf = (row: MapRow): string => row.map(s => s.text).join('')
const input = { repos: [ROOT], clashes: [], now: NOW }

test('cells count wide characters twice and combining marks not at all', async () => {
  expect(cellWidth('Đất')).toBe(3)
  expect(cellWidth('Đa\u0302\u0301t')).toBe(3)
  expect(cellWidth('中文')).toBe(4)
  expect(cellWidth(fitCells('中文中文', 5))).toBe(5)
  expect(fitCells('ab', 4)).toBe('ab  ')
  expect(fitCells('abcdef', 4)).toBe('abc…')
})

test('a repository block carries its name, its folders and their counts', async () => {
  const rows = mapRows({ ...input, edits: [edit('src/order/a.ts', 3), edit('src/order/b.ts'), edit('docs/c.md')] }, 30, 60)
  const all = rows.map(textOf).join('\n')
  expect(all).toContain('shop-api')
  expect(all).toContain('src/order')
  expect(all).toContain('2 tệp')
  expect(all).toContain('docs')
})

test('a folder with more files gets the wider tile', async () => {
  const rows = mapRows({ ...input, edits: [edit('big/a'), edit('big/b'), edit('big/c'), edit('small/d')] }, 30, 60)
  const tiles = rows.find(r => textOf(r).includes('big')) as MapRow
  const widthOf = (name: string): number => cellWidth(tiles.find(s => s.text.includes(name))?.text ?? '')
  expect(widthOf('big')).toBeGreaterThan(widthOf('small'))
})

test('no row is wider than the pane, at every width and height', async () => {
  const edits = ['một/thư mục/rất dài tên là thế này/a', 'b/c', '中文目录/d', 'e', 'f/g/h'].map(p => edit(p))
  const clashes = [{ path: `${ROOT}/b/c`, sessionId: 's', name: 'phiên sửa hoá đơn rất dài tên', at: NOW }]
  for (const width of [26, 40, 96]) {
    for (const height of [1, 4, 9, 30]) {
      const rows = mapRows({ ...input, edits, clashes }, height, width)
      expect(rows.length <= height).toBe(true)
      for (const row of rows) expect(cellWidth(textOf(row)) <= width).toBe(true)
    }
  }
})

test('a clash is on top, in the warning colour, with the other session', async () => {
  const clashes = [{ path: `${ROOT}/src/a.ts`, sessionId: 's', name: 'billing-fix', at: NOW - 3 * 60_000 }]
  const rows = mapRows({ ...input, edits: [edit('src/a.ts')], clashes }, 30, 60)
  expect(textOf(rows[0] as MapRow)).toContain('billing-fix')
  expect(textOf(rows[0] as MapRow)).toContain('a.ts')
  expect(rows.some(r => r.some(s => s.background !== undefined && s.text.includes('src')))).toBe(true)
})

test('too few rows say how many folders are left out', async () => {
  const edits = Array.from({ length: 30 }, (_, i) => edit(`folder-${i}/a`))
  const rows = mapRows({ ...input, edits }, 4, 30)
  expect(rows).toHaveLength(4)
  expect(textOf(rows.at(-1) as MapRow)).toMatch(/thư mục nữa/)
})

test('a file outside every known repository still has a place', async () => {
  const rows = mapRows({ ...input, edits: [{ path: '/tmp/notes/x.md', at: NOW, count: 1 }] }, 10, 40)
  expect(rows.map(textOf).join('\n')).toContain('notes')
})

test('two working trees of one name stay two blocks', () => {
  const edits = ['/one/app/src/a.ts', '/two/app/src/b.ts'].map((path, i) => ({ path, at: 1000 - i, count: 1 }))
  const text = mapRows({ edits, repos: ['/one/app', '/two/app'], clashes: [], now: 1000 }, 40, 60).map(r => r.map(s => s.text).join(''))
  expect(text.filter(l => l.includes('app'))).toHaveLength(2)
})
