import { INFO_ROWS, MAX_SCENE_COLUMNS, MAX_SCENE_ROWS } from './layout'

/** The frames of tools/gen-citadel.py are 5:2; frame `NN.png` has the first NN of the 16 window groups lit. */
const PICTURE_ASPECT = 5 / 2
const PICTURE_DIR = 'assets/citadel'
/** Below this the castle is too small to read. */
const MIN_PICTURE_ROWS = 6
/** A tall pane lets the picture grow past the cell-art scene, so it still reaches both edges of a wide pane, while this many rows stay for the rest. */
const MAX_PICTURE_ROWS = 20
const ROOMY_INFO_ROWS = 28
/** Cell width over height when the terminal does not say. */
const DEFAULT_CELL_RATIO = 1 / 2
/** Terminals that draw a PNG they are given the path of. */
const PICTURE_TERMS: readonly string[] = ['xterm-ghostty', 'xterm-kitty']

export type CellPixels = { width: number; height: number }
/** The most cells a picture may take. */
export type PictureLimits = { columns: number; rows: number }
const CELL_LIMITS: PictureLimits = { columns: MAX_SCENE_COLUMNS, rows: MAX_PICTURE_ROWS }
export type TerminalEnv = { term: string | undefined; tmux: string | undefined; ssh: string | undefined }

/** Whether the terminal can open the picture files itself: not through tmux, nor from the far end of an ssh connection. */
export function hasPictures({ term, tmux, ssh }: TerminalEnv): boolean {
  return term !== undefined && PICTURE_TERMS.includes(term) && !tmux && !ssh
}

/** The picture's size in cells, as near its shape as whole cells come: the terminal keeps the picture's shape and centres it in them. Taller than the cell-art scene only where the pane has rows to spare. Undefined when the pane is too small. */
export function pictureLayout(innerColumns: number, bodyRows: number, cell: CellPixels | undefined, limits: PictureLimits = CELL_LIMITS): { columns: number; rows: number } | undefined {
  const cellRatio = cell !== undefined && cell.width > 0 && cell.height > 0 ? cell.width / cell.height : DEFAULT_CELL_RATIO
  const rowsPerColumn = cellRatio / PICTURE_ASPECT
  const maxRows = Math.max(Math.min(MAX_SCENE_ROWS, bodyRows - INFO_ROWS), Math.min(limits.rows, bodyRows - ROOMY_INFO_ROWS))
  const columns = Math.min(limits.columns, innerColumns, Math.floor(maxRows / rowsPerColumn))
  const rows = Math.round(columns * rowsPerColumn)

  return rows < MIN_PICTURE_ROWS ? undefined : { columns, rows }
}

export function pictureFile(root: string, lit: number): string {
  return `${root}/${PICTURE_DIR}/${String(lit).padStart(2, '0')}.png`
}
