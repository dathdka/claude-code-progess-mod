import { expect, test } from 'claude-code/testing'

import type { NightItem, NightQueue, NightRun, NightState } from '../types'
import { nightButtons, nightLines, nightList } from './nightlines'
import type { NightLine } from './nightlines'
import { EMPTY_QUEUE, NO_RUN } from './nightqueue'

const NOW = 1_700_000_000_000
const MIN = 60_000
const items = (...states: NightState[]): NightItem[] => states.map((state, i) => ({ id: String(i), text: `việc ${i + 1}`, state, note: '' }))
const queue = (change: Partial<NightQueue>): NightQueue => ({ ...EMPTY_QUEUE, owner: 'self', ...change })
const run = (change: Partial<NightRun>): NightRun => ({ ...NO_RUN, ...change })
const text = (l: NightLine): string => (l.buttons === undefined ? l.cells.map(c => c.text).join('') : l.buttons.map(b => `[${b.label}]`).join(' '))
const drawn = (q: NightQueue, r: NightRun = NO_RUN, rows = 8, width = 60): string[] => nightLines(q, r, NOW, width, rows).map(text)

test('an empty queue takes no row', () => {
  expect(drawn(queue({}))).toEqual([])
})

test('a queue that waits shows its items and how to start them', () => {
  expect(drawn(queue({ items: items('waiting', 'waiting') }))).toEqual(['Ca đêm  2 việc chờ', '○ việc 1', '○ việc 2', '[Bắt đầu] [Khi sắp reset]'])
})

test('a running shift says how far it is, what it waits for, and can be stopped', () => {
  const five = queue({ isRunning: true, items: items('done', 'running', 'waiting', 'waiting', 'waiting') })
  expect(drawn(five, run({ phase: 'on', itemId: '1' }))).toEqual(['Ca đêm  2 / 5, đang chạy', '✓ việc 1', '● việc 2', '○ việc 3', '○ việc 4', '○ việc 5', '[Dừng]'])
  expect(drawn(five, run({ phase: 'reset', until: NOW + 80 * MIN }))[0]).toBe('Ca đêm  1 / 5, chờ reset 1h20m')
  expect(drawn(five, run({ phase: 'late', until: NOW + 80 * MIN }))[0]).toBe('Ca đêm  1 / 5, chờ gần giờ reset (1h20m)')
  expect(drawn(five, run({ phase: 'on', block: 'phiên đang bận' }))[0]).toBe('Ca đêm  1 / 5, chờ: phiên đang bận')
})

test('the card tells each outcome and the cost', () => {
  const [a, b, c] = items('done', 'stopped', 'waiting') as [NightItem, NightItem, NightItem]
  const card = queue({ items: [a, { ...b, note: 'chờ bạn duyệt' }, c], end: { why: 'chờ bạn duyệt', cost: { usd: 1.204, five: 12, seven: 2 } } })
  expect(drawn(card)).toEqual(['Ca đêm  1 / 3 xong, dừng: chờ bạn duyệt', '✓ việc 1', '✗ việc 2  chờ bạn duyệt', '○ việc 3', 'Ước tính $1.20, 5 giờ +12%, 7 ngày +2%', '[Bắt đầu] [Khi sắp reset]'])
  expect(nightList(card, 'x')).toContain('2. ✗ việc 2 (chờ bạn duyệt)')
})

test('it never takes more rows or cells than it has, and drops the items before the title and the stop button', () => {
  const long = queue({ isRunning: true, items: Array.from({ length: 20 }, (_, i) => ({ id: String(i), text: `một việc rất dài ${'x'.repeat(90)}`, state: i < 9 ? ('done' as const) : i === 9 ? ('running' as const) : ('waiting' as const), note: i < 9 ? 'chờ bạn: duyệt push nhánh' : '' })) })
  const card = { ...long, isRunning: false, end: { why: 'bạn nhập câu mới', cost: { usd: 1, five: 1, seven: 1 } } }
  for (const [q, r] of [[long, run({ phase: 'on', itemId: '9' })], [card, NO_RUN]] as const)
    for (let rows = 0; rows <= 8; rows += 1)
      for (const width of [6, 12, 22, 40, 94]) {
        const lines = drawn(q, r, rows, width)
        expect(lines.length).toBeLessThan(rows + 1)
        for (const line of nightLines(q, r, NOW, width, rows)) if (line.buttons === undefined) expect(text(line).length).toBeLessThan(Math.max(width, 9) + 1)
      }
  expect(drawn(long, run({ phase: 'on', itemId: '9' }), 2)).toEqual(['Ca đêm  10 / 20, đang chạy', '[Dừng]'])
  expect(drawn(long, run({ phase: 'on', itemId: '9' }), 8).filter(l => l.startsWith('●'))).toHaveLength(1)
  expect(nightButtons(card, NO_RUN, 12).map(b => b.act)).toEqual(['start'])
})
