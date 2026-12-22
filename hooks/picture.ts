import { INFO_ROWS, MAX_SCENE_COLUMNS, MAX_SCENE_ROWS } from './layout'

/** The frames of tools/gen-citadel.py are 5:2; frame `NN.png` has the first NN of the 16 window groups lit. */
const PICTURE_ASPECT = 5 / 2
const PICTURE_DIR = 'assets/citadel'
/** Below this the castle is too small to read. */
const MIN_PICTURE_ROWS = 6
/** Cell width over height when the terminal does not say. */
const DEFAULT_CELL_RATIO = 1 / 2
/** Terminals that draw a PNG they are given the path of. */
const PICTURE_TERMS: readonly string[] = ['xterm-ghostty', 'xterm-kitty']

export type CellPixels = { width: number; height: number }
export type TerminalEnv = { term: string | undefined; tmux: string | undefined; ssh: string | undefined }

/** Whether the terminal can open the picture files itself: not through tmux, nor from the far end of an ssh connection. */
export function hasPictures({ term, tmux, ssh }: TerminalEnv): boolean {
  return term !== undefined && PICTURE_TERMS.includes(term) && !tmux && !ssh
}

/** The picture's size in cells, its shape kept: a terminal stretches a picture to its box. Never taller than the cell-art scene, so the rows left for tasks are the same. Undefined when the pane is too small. */
export function pictureLayout(innerColumns: number, bodyRows: number, cell: CellPixels | undefined): { columns: number; rows: number } | undefined {
  const cellRatio = cell !== undefined && cell.width > 0 && cell.height > 0 ? cell.width / cell.height : DEFAULT_CELL_RATIO
  const rowsPerColumn = cellRatio / PICTURE_ASPECT
  const maxRows = Math.min(MAX_SCENE_ROWS, bodyRows - INFO_ROWS)
  const columns = Math.min(MAX_SCENE_COLUMNS, innerColumns, Math.floor(maxRows / rowsPerColumn))
  const rows = Math.round(columns * rowsPerColumn)

  return rows < MIN_PICTURE_ROWS ? undefined : { columns, rows }
}

export function pictureFile(root: string, lit: number): string {
  return `${root}/${PICTURE_DIR}/${String(lit).padStart(2, '0')}.png`
}
