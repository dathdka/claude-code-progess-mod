/**
 * One fixed palette on a fixed dark card, taken from the painting: legible whatever the terminal's own background is.
 * `lamp` marks progress, the current item, the open tab and a session that waits for the user; `warn` marks warnings only.
 */
export const COLORS = {
  card: '#171d27',
  lens: '#232c3a',
  text: '#d3d9e2',
  muted: '#94a0b2',
  dim: '#8390a4',
  track: '#3a475a',
  lamp: '#ebcb7a',
  warn: '#f2806f',
} as const

/** The folder tiles of the land map: one hue, the lamp's, from a little edited to the most. */
export const LAND_SHADES = ['#3d3a30', '#66593a', '#a58f55', '#ebcb7a'] as const

/** The bar behind a figure: the bar's filled part, that of a hot one, and the rest. */
export const FILLS = { full: '#3f4d66', hot: '#653632', rest: '#232c3a' } as const

export type Tone = 'text' | 'muted' | 'dim' | 'lamp' | 'warn'
/** A row of the pane in one colour. `phase` is the index of the plan phase the row names; `act` names what a press on the row does. */
export type PaneLine = { text: string; tone: Tone; isBold: boolean; phase?: number; act?: string }

/** A piece of a row in its own colour. */
export type Segment = { text: string; tone: Tone | 'track'; isBold?: boolean; fill?: keyof typeof FILLS }

const BAR_CELL = '━'
const RULE_CELL = '─'
/** Cells between two columns. */
export const GAP = 2
const LEFT_SHARE = 3
const LEFT_MAX = 18

export function truncate(text: string, width: number): string {
  if (width <= 1) return text.slice(0, Math.max(0, width))

  return text.length <= width ? text : `${text.slice(0, width - 1)}…`
}

export function barParts(percent: number, width: number): { filled: string; rest: string } {
  const count = Math.round((Math.min(100, Math.max(0, percent)) / 100) * width)

  return { filled: BAR_CELL.repeat(count), rest: BAR_CELL.repeat(width - count) }
}

/** The rule that runs from a section's title to its right text, or to the edge: what is left of `width`, a blank cell beside each text. */
export function ruleBetween(title: string, right: string, width: number): string {
  const taken = title.length + 1 + (right === '' ? 0 : right.length + 1)

  return RULE_CELL.repeat(Math.max(0, width - taken))
}

/** The first column's width, its gap included: the same for every line of the pane's lower part, so they align. */
const leftWidth = (width: number): number => Math.min(LEFT_MAX, Math.floor(width / LEFT_SHARE))

/** Three columns that together fill `width`: the last one ends at the right edge and is dropped when it does not fit. `cutMiddle` shortens the second. */
export function columns(left: string, middle: string, right: string, width: number, cutMiddle = truncate): { left: string; middle: string; right: string } {
  const leftRoom = leftWidth(width)
  const wanted = right === '' ? '' : `${' '.repeat(GAP)}${right}`
  const end = leftRoom + wanted.length > width ? '' : wanted
  const middleRoom = Math.max(0, width - leftRoom - end.length)

  return { left: truncate(left, leftRoom - GAP).padEnd(leftRoom), middle: cutMiddle(middle, middleRoom).padEnd(middleRoom), right: end }
}

/** `text` with `count` at the right edge; the text is cut, never the count. */
export function withCount(text: string, count: string, width: number): string {
  if (count === '') return truncate(text, width)
  const room = Math.max(0, width - count.length - GAP)

  return truncate(`${truncate(text, room).padEnd(room)}${' '.repeat(GAP)}${count}`, width)
}
