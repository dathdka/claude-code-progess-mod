import { expect, test } from 'claude-code/testing'

import { barSvg, deskRow, inkOf } from './deskrows'
import type { Segment } from './style'

const seg = (text: string, more: Partial<Segment> = {}): Segment => ({ text, tone: 'text', ...more })
const said = (row: Segment[], width = 40) => deskRow(row, width).columns.map(c => c.words.map(w => w.text).join('|'))

test('a mark before the text becomes the state it stands for', () => {
  const { columns, indent } = deskRow([seg('  ● Sửa API')], 40)
  expect(columns.map(c => [c.mark, c.words[0]?.text])).toEqual([['now', 'Sửa API']])
  expect(indent).toBe(2)
  expect(deskRow([seg('✓ xong')], 40).columns[0]?.mark).toBe('done')
  expect(deskRow([seg('○ sau')], 40).columns[0]?.mark).toBe('todo')
})

test('runs of blanks part the columns, also over two segments, and a single blank does not', () => {
  expect(said([seg('Chia quân   mở ở cấp 12')])).toEqual(['Chia quân', 'mở ở cấp 12'])
  expect(said([seg('a '), seg(' b')])).toEqual(['a', 'b'])
  expect(said([seg('a '), seg('b')])).toEqual(['a |b'])
  expect(deskRow([seg('a     '), seg('b')], 40).columns.map(c => c.at)).toEqual([0, 6])
})

test('the last column is at the edge only when the row is as wide as the pane', () => {
  expect(deskRow([seg('tên'.padEnd(18)), seg('2h')], 20).isFlush).toBe(true)
  expect(deskRow([seg('tên'.padEnd(18)), seg('2h')], 30).isFlush).toBe(false)
  expect(deskRow([seg('x'.repeat(20))], 20).isFlush).toBe(false)
})

test('a rule makes a title of its row and is not drawn', () => {
  const row = deskRow([seg('Cần bạn '), seg('─'.repeat(10), { tone: 'track' }), seg(' 1')], 20)
  expect(row.isTitle).toBe(true)
  expect(row.isFlush).toBe(true)
  expect(row.columns.map(c => c.words[0]?.text.trim())).toEqual(['Cần bạn', '1'])
})

test('a run of bar cells becomes a bar with its shares, apart from the words beside it', () => {
  const [bar, words] = deskRow([seg('━━━', { tone: 'lamp' }), seg('━', { tone: 'track' }), seg(' 3 / 4')], 40).columns
  expect(bar?.bar).toEqual({ parts: [{ share: 3, tone: 'lamp' }, { share: 1, tone: 'track' }], isStepped: false })
  expect(words?.words[0]?.text).toBe('3 / 4')
})

test('an empty row has no columns', () => {
  expect(deskRow([seg('   ')], 40).columns).toEqual([])
  expect(deskRow([], 40).columns).toEqual([])
})

test('the parts of a bar fill it whole, without the gaps, and a part of nothing is left out', () => {
  const widths = (svg: string) => [...svg.matchAll(/<rect x="[\d.]+" width="([\d.]+)"/g)].map(m => Number(m[1]))
  expect(widths(barSvg([{ share: 1, color: 'a' }, { share: 3, color: 'b' }], 0))).toEqual([250, 750])
  expect(widths(barSvg([{ share: 1, color: 'a' }, { share: 1, color: 'b' }], 10))).toEqual([495, 495])
  expect(widths(barSvg([{ share: 0, color: 'a' }, { share: 1, color: 'b' }], 0))).toEqual([1000])
  expect(widths(barSvg([{ share: 0, color: 'a' }], 0))).toEqual([1000])
})

test('bold yellow words are set in the text colour, where the weight says the same', () => {
  expect(inkOf({ tone: 'lamp', isBold: true })).toBe('text')
  expect(inkOf({ tone: 'lamp', isBold: false })).toBe('lamp')
})
