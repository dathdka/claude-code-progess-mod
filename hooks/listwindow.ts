import type { PaneLine } from './style'

/** Below this many rows a scrolled list has no room to say what is out of view. */
const MIN_ROWS_WITH_COUNTS = 3

/** The first and last item shown in `rows` rows around `focus`, with room for a row above and a row below that count the rest. */
function windowOf(count: number, focus: number, rows: number): { start: number; end: number } {
  if (count <= rows) return { start: 0, end: count }
  if (rows < MIN_ROWS_WITH_COUNTS) {
    const start = Math.max(0, Math.min(focus, count - rows))
    return { start, end: start + rows }
  }
  const fits = (start: number) => count - start <= rows - (start > 0 ? 1 : 0)
  let start = Math.max(0, focus - 1)
  while (start > 0 && fits(start - 1)) start -= 1
  const room = rows - (start > 0 ? 1 : 0)
  if (count - start <= room) return { start, end: count }
  // one row goes to the count below: a window too small for the item before the current one starts at the current one
  const body = room - 1
  if (focus >= start + body) start = Math.max(1, focus - body + 1)

  return { start, end: start + body }
}

export const hiddenBelow = (count: number): PaneLine => ({ text: `  ↓ ${count} mục`, tone: 'dim', isBold: false })
const hiddenAbove = (count: number): PaneLine => ({ text: `  ↑ ${count} mục`, tone: 'dim', isBold: false })

/** One line per item in at most `maxRows` rows, scrolled so the item at `focus` shows, with a count of what is out of view. */
export function scrolledLines<T>(items: readonly T[], focus: number, maxRows: number, draw: (item: T, index: number) => PaneLine): PaneLine[] {
  const rows = Math.max(1, maxRows)
  const { start, end } = windowOf(items.length, focus, rows)
  const hasCounts = rows >= MIN_ROWS_WITH_COUNTS

  return [
    ...(start > 0 && hasCounts ? [hiddenAbove(start)] : []),
    ...items.slice(start, end).map((item, offset) => draw(item, start + offset)),
    ...(end < items.length && hasCounts ? [hiddenBelow(items.length - end)] : []),
  ]
}
