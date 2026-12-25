/** Written by tools/gen-knights.py: how large the pictures in assets/knights are. A file holds the picture as rgba, then for each frame of the breath and of the strike how far each point of a grid has moved, x and y, as signed bytes. */
export type FigureSize = { width: number; height: number; columns: number; rows: number }

export const FIGURE_MARGIN = 10
export const GRID_STEP = 4
export const IDLE_FRAMES = 12
export const STRIKE_FRAMES = 10
export const IDLE_UNIT = 12
export const STRIKE_UNIT = 1

export const FIGURES = {
  'nameless': { width: 105, height: 188, columns: 28, rows: 48 },
  'dragon-1': { width: 163, height: 192, columns: 42, rows: 49 },
  'dragon-2': { width: 236, height: 204, columns: 60, rows: 52 },
  'dragon-3': { width: 195, height: 234, columns: 50, rows: 60 },
  'dragon-4': { width: 229, height: 252, columns: 59, rows: 64 },
  'seraph-1': { width: 126, height: 192, columns: 33, rows: 49 },
  'seraph-2': { width: 217, height: 210, columns: 56, rows: 54 },
  'seraph-3': { width: 212, height: 236, columns: 54, rows: 60 },
  'seraph-4': { width: 256, height: 254, columns: 65, rows: 65 },
  'tree-1': { width: 150, height: 192, columns: 39, rows: 49 },
  'tree-2': { width: 219, height: 210, columns: 56, rows: 54 },
  'tree-3': { width: 169, height: 238, columns: 44, rows: 61 },
  'tree-4': { width: 193, height: 254, columns: 50, rows: 65 },
  'boss': { width: 240, height: 256, columns: 61, rows: 65 },
} as const satisfies Record<string, FigureSize>
export type FigureName = keyof typeof FIGURES
