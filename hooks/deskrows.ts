import type { Segment, Tone } from './style'

/** What stands before a row's text: a task's or a step's state. */
export type Mark = 'done' | 'now' | 'todo'
export type Words = { text: string; tone: Segment['tone']; isBold: boolean }
/** Parts of a bar with how much of it each takes; `isStepped` when they are steps with a gap between them. */
export type Bar = { parts: ReadonlyArray<{ share: number; tone: Segment['tone'] }>; isStepped: boolean }
/** A piece of a row that begins `at` cells from the left. */
export type Column = { at: number; mark?: Mark; words: Words[]; bar?: Bar }
/** A row as columns; `isFlush` when the last one ends at the right edge, `isTitle` when a rule ran through it. */
export type DeskRow = { indent: number; columns: Column[]; isFlush: boolean; isTitle: boolean }

const MARKS: Readonly<Record<string, Mark>> = { '✓': 'done', '●': 'now', '○': 'todo' }
const MARK = /^([✓●○]) /
const RULE = /^─+$/
const BAR = /^ ?━+$/
/** A blank run this long parts two columns; a shorter one is a space between words. */
const COLUMN_GAP = /( {2,})/

type Piece = Segment & { at: number }

/** The row cut at its column gaps and rules, each piece with where it began. */
function piecesOf(row: readonly Segment[]): { pieces: Array<Piece | 'gap'>; length: number; isTitle: boolean } {
  const pieces: Array<Piece | 'gap'> = []
  let at = 0
  let isTitle = false
  // the blank cells that end one segment and begin the next are one gap
  let blank = 0
  for (const segment of row) {
    if (RULE.test(segment.text)) {
      isTitle = true
      pieces.push('gap')
      at += segment.text.length
      blank = 0
      continue
    }
    for (const text of segment.text.split(COLUMN_GAP)) {
      const lead = text.length - text.trimStart().length
      if (blank + lead >= 2 || (text.trim() === '' && blank + text.length >= 2)) pieces.push('gap')
      if (text.trim() !== '') pieces.push({ ...segment, text, at: at + lead })
      blank = text.trim() === '' ? blank + text.length : text.length - text.trimEnd().length
      at += text.length
    }
  }

  return { pieces, length: at, isTitle }
}

function columnOf(pieces: readonly Piece[]): Column {
  const at = pieces[0]?.at ?? 0
  if (pieces.every(p => BAR.test(p.text))) {
    return { at, words: [], bar: { parts: pieces.map(p => ({ share: p.text.trim().length, tone: p.tone })), isStepped: pieces.some(p => p.text.startsWith(' ')) } }
  }
  const textOf = (text: string, i: number) => (i === pieces.length - 1 ? text.trimEnd() : text)
  const words = pieces.map((p, i): Words => ({ text: textOf(i === 0 ? p.text.trimStart() : p.text, i), tone: p.tone, isBold: p.isBold === true }))
  const [first, ...rest] = words
  const found = first === undefined ? null : MARK.exec(first.text)
  if (first === undefined || found === null) return { at, words }

  return { at, mark: MARKS[found[1] ?? ''], words: [{ ...first, text: first.text.slice(2) }, ...rest].filter(w => w.text !== '') }
}

/** Reads a row made for a terminal's cells, `width` of them, as what it says: its columns, marks and bars, so that it can be set in a proportional face. */
export function deskRow(row: readonly Segment[], width: number): DeskRow {
  const { pieces, length, isTitle } = piecesOf(row)
  const groups: Piece[][] = [[]]
  for (const piece of pieces) {
    const last = groups.at(-1) ?? []
    // a bar and the words beside it are two columns, whatever stands between them
    const isTurn = piece !== 'gap' && last.length > 0 && BAR.test(last.at(-1)?.text ?? '') !== BAR.test(piece.text)
    if (piece === 'gap' || isTurn) groups.push([])
    if (piece !== 'gap') groups.at(-1)?.push(piece)
  }
  const columns = groups.filter(g => g.length > 0).map(columnOf)

  return { indent: columns[0]?.at ?? 0, columns, isFlush: columns.length > 1 && (isTitle || length >= width), isTitle }
}

/** The colour of words set in a proportional face: weight marks what matters there, and the lamp's yellow is left to figures and marks. */
export const inkOf = ({ tone, isBold }: Pick<Words, 'tone' | 'isBold'>): Tone | 'track' => (tone === 'lamp' && isBold ? 'text' : tone)

/** An SVG as wide as it is given room, its parts side by side: `gap` is a share of the width. */
export function barSvg(parts: ReadonlyArray<{ share: number; color: string }>, gap: number): string {
  const total = parts.reduce((sum, p) => sum + p.share, 0)
  if (total <= 0) return barSvg([{ share: 1, color: parts[0]?.color ?? 'none' }], 0)
  const room = WIDE - gap * (parts.length - 1)
  let x = 0
  const rects = parts.map(({ share, color }, i) => {
    const width = (share / total) * room
    const rect = width <= 0 ? '' : `<rect x="${(x + i * gap).toFixed(1)}" width="${width.toFixed(1)}" height="4" fill="${color}"/>`
    x += width

    return rect
  })

  return `<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="4" viewBox="0 0 ${WIDE} 4" preserveAspectRatio="none">${rects.join('')}</svg>`
}
const WIDE = 1000

/** The gap that parts `count` steps, thinner the more there are. */
export const stepGap = (count: number): number => Math.min(6, 120 / Math.max(1, count))
