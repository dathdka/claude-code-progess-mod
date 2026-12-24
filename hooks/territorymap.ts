import type { OwnEdit } from '../types'
import type { Clash } from './territory'
import { COLORS, LAND_SHADES } from './style'

/** A piece of a map row; a tile is a piece with a background. */
export type MapSpan = { text: string; color: string; background?: string; isBold?: boolean }
export type MapRow = MapSpan[]
export type MapInput = { edits: readonly OwnEdit[]; repos: readonly string[]; clashes: readonly Clash[]; now: number }

type Folder = { name: string; files: number; edits: number; clashName: string }
type Block = { name: string; at: number; files: number; folders: Folder[] }
type Tile = { folder: Folder; width: number }

const MIN_TILE = 9
/** A blank at each side of a tile's text. */
const TILE_PAD = 2
/** A clashing tile's text is `⚠ ` and the other session's name. */
const WARN_MARK = 2
const TILE_GAP = 1
const CLASH_ROWS = 3
const OUTSIDE = 'ngoài repo'
const MINUTE_MS = 60_000

/** Wide in a terminal: East Asian characters and emoji. */
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1f64f}\u{1f900}-\u{1f9ff}\u{20000}-\u{3fffd}]/u
/** Takes no cell: combining marks (a decomposed Vietnamese letter) and joiners. */
const ZERO = /[\p{Mn}\p{Me}\u200b-\u200f]/u

const charWidth = (char: string): number => (ZERO.test(char) ? 0 : WIDE.test(char) ? 2 : 1)

export function cellWidth(text: string): number {
  let width = 0
  for (const char of text) width += charWidth(char)

  return width
}

/** `text` in exactly `width` cells: cut with `…`, padded with blanks. */
export function fitCells(text: string, width: number): string {
  if (width <= 0) return ''
  const whole = cellWidth(text)
  if (whole <= width) return `${text}${' '.repeat(width - whole)}`
  let cut = ''
  let used = 0
  for (const char of text) {
    if (used + charWidth(char) > width - 1) break
    cut += char
    used += charWidth(char)
  }

  return `${cut}…${' '.repeat(width - 1 - used)}`
}

/** A folder's name keeps its end, which tells folders apart. */
function fitTail(text: string, width: number): string {
  if (cellWidth(text) <= width) return fitCells(text, width)
  const chars = [...text]
  while (chars.length > 0 && cellWidth(chars.join('')) > width - 1) chars.shift()

  return fitCells(`…${chars.join('')}`, width)
}

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1) || path
const dirName = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))

/** The repository a file lies in (the deepest one known) and its folder there. */
function placeOf(path: string, repos: readonly string[]): { root: string; folder: string } {
  const root = [...repos].filter(r => path.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0]
  if (root === undefined) return { root: '', folder: baseName(dirName(path)) || '/' }

  return { root, folder: dirName(path.slice(root.length + 1)) || '(gốc)' }
}

function addFile(block: Block, name: string, edit: OwnEdit, clashName: string): Block {
  const old = block.folders.find(f => f.name === name)
  const folder = { name, files: (old?.files ?? 0) + 1, edits: (old?.edits ?? 0) + edit.count, clashName: old?.clashName || clashName }

  return { ...block, at: Math.max(block.at, edit.at), files: block.files + 1, folders: [...block.folders.filter(f => f.name !== name), folder] }
}

/** Repositories by their latest edit; in each, clashing folders first, then the most edited, so a cut keeps what matters. */
function blocksOf({ edits, repos, clashes }: MapInput): Block[] {
  const blocks = new Map<string, Block>()
  for (const edit of edits) {
    const { root, folder } = placeOf(edit.path, repos)
    const clashName = clashes.find(c => c.path === edit.path)?.name ?? ''
    // by its path: two worktrees may have the same name
    blocks.set(root, addFile(blocks.get(root) ?? { name: root === '' ? OUTSIDE : baseName(root), at: 0, files: 0, folders: [] }, folder, edit, clashName))
  }
  const rank = (a: Folder, b: Folder): number => Number(b.clashName !== '') - Number(a.clashName !== '') || b.edits - a.edits

  return [...blocks.values()].sort((a, b) => b.at - a.at).map(b => ({ ...b, folders: [...b.folders].sort(rank) }))
}

/** Tiles as wide as their share of the repository's files, packed into lines of at most `width` cells. */
function tileLines(block: Block, width: number): Tile[][] {
  const lines: Tile[][] = []
  let used = width + 1
  for (const folder of block.folders) {
    const share = Math.floor((folder.files / block.files) * width)
    // a clashing tile is wide enough for the other session's name, the pane allowing
    const floor = folder.clashName === '' ? MIN_TILE : Math.max(MIN_TILE, cellWidth(folder.clashName) + WARN_MARK + TILE_PAD)
    const size = Math.min(width, Math.max(floor, share))
    if (used + TILE_GAP + size > width) {
      lines.push([])
      used = -TILE_GAP
    }
    lines.at(-1)?.push({ folder, width: size })
    used += TILE_GAP + size
  }

  return lines
}

function paint(folder: Folder, most: number): { color: string; background: string } {
  if (folder.clashName !== '') return { color: COLORS.card, background: COLORS.warn }
  const level = Math.max(0, Math.ceil((folder.edits / most) * LAND_SHADES.length) - 1)

  return { color: level < LAND_SHADES.length / 2 ? COLORS.text : COLORS.card, background: LAND_SHADES[level] as string }
}

const spaced = (spans: readonly MapSpan[]): MapRow => spans.flatMap((s, i) => (i === 0 ? [s] : [{ text: ' '.repeat(TILE_GAP), color: COLORS.card }, s]))

/** The counts that fit: both, or the files alone rather than a cut word. */
function counts(f: Folder, width: number): string {
  const both = `${f.files} tệp · ${f.edits} lần`

  return cellWidth(both) <= width ? both : `${f.files} tệp`
}

/** One line of tiles: the names, what is in them (or who else is there) and a half-block lip; a short pane gets the names alone. */
function tileRows(line: readonly Tile[], most: number, isShort: boolean): MapRow[] {
  const face = (text: (t: Tile) => string, isBold: boolean): MapRow => spaced(line.map(t => ({ text: text(t), ...paint(t.folder, most), isBold })))
  const name = face(t => ` ${fitTail(t.folder.name, t.width - TILE_PAD)} `, true)
  if (isShort) return [name]
  const detail = face(t => ` ${fitCells(t.folder.clashName === '' ? counts(t.folder, t.width - TILE_PAD) : `⚠ ${t.folder.clashName}`, t.width - TILE_PAD)} `, false)
  const lip = spaced(line.map(t => ({ text: '▀'.repeat(t.width), color: paint(t.folder, most).background })))

  return [name, detail, lip]
}

function titleRow(block: Block, width: number): MapRow {
  const right = fitCells(` ${block.files} tệp`, Math.min(width, cellWidth(` ${block.files} tệp`)))
  const name = fitCells(block.name, Math.max(0, Math.min(cellWidth(block.name), width - cellWidth(right) - 4))).trimEnd()
  const rule = '─'.repeat(Math.max(0, width - cellWidth(name) - cellWidth(right) - 3))

  return [
    { text: '▌ ', color: COLORS.lamp },
    { text: name, color: COLORS.text, isBold: true },
    { text: ` ${rule}`, color: COLORS.track },
    { text: right, color: COLORS.muted },
  ]
}

function clashRows(clashes: readonly Clash[], now: number, width: number): MapRow[] {
  return clashes.slice(0, CLASH_ROWS).map(c => {
    const age = ` ${Math.max(0, Math.floor((now - c.at) / MINUTE_MS))}m`

    return [{ text: `${fitCells(`⚠ ${baseName(c.path)} · ${c.name}`, width - age.length)}${age}`, color: COLORS.warn, isBold: true }]
  })
}

/** Rows cut to `height`, the last one saying how many folders are not drawn. */
function cutRows(rows: ReadonlyArray<{ row: MapRow; folders: number }>, height: number, width: number): MapRow[] {
  if (rows.length <= height) return rows.map(r => r.row)
  const kept = rows.slice(0, Math.max(0, height - 1))
  const hidden = rows.slice(kept.length).reduce((sum, r) => sum + r.folders, 0)
  const note = { text: fitCells(`+${hidden} thư mục nữa`, width).trimEnd(), color: COLORS.dim }

  return height <= 0 ? [] : [...kept.map(r => r.row), [note]]
}

/** The land tab in at most `height` rows of at most `width` cells: the clashes, then a block of folder tiles per repository. */
export function mapRows(input: MapInput, height: number, width: number): MapRow[] {
  const blocks = blocksOf(input)
  const most = Math.max(1, ...blocks.flatMap(b => b.folders.map(f => f.edits)))
  const head = clashRows(input.clashes, input.now, width).map(row => ({ row, folders: 0 }))
  const body = (isShort: boolean) => [
    ...head,
    ...blocks.flatMap(block => [
      { row: titleRow(block, width), folders: 0 },
      // the folders of a line are counted on its first row, the one a cut removes first
      ...tileLines(block, width).flatMap(line => tileRows(line, most, isShort).map((row, i) => ({ row, folders: i === 0 ? line.length : 0 }))),
    ]),
  ]
  const full = body(false)

  return cutRows(full.length <= height ? full : body(true), height, width)
}
