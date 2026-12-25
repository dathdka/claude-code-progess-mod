import { parseFigure } from './champion'
import type { Figure } from './champion'
import { FIGURES, IDLE_FRAMES, STRIKE_FRAMES } from './figures'
import type { FigureName } from './figures'

/** For tests only: the length of a figure's file. */
export function figureBytes(name: FigureName): number {
  const { width, height, columns, rows } = FIGURES[name]

  return width * height * 4 + columns * rows * 2 * (IDLE_FRAMES + STRIKE_FRAMES)
}

/** A figure that is one solid block, and leans one step to the right in every frame after the first. */
export function fakeFigure(name: FigureName): Figure {
  const { width, height, columns, rows } = FIGURES[name]
  const bytes = new Uint8Array(figureBytes(name)).fill(200, 0, width * height * 4)
  for (let i = 3; i < width * height * 4; i += 4) bytes[i] = 255
  const grid = columns * rows * 2
  for (let i = width * height * 4 + grid; i < bytes.length; i += 2) bytes[i] = 20
  const figure = parseFigure(name, bytes)
  if (figure === undefined) throw new Error('not the length of a figure')

  return figure
}
