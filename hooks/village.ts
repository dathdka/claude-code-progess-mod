import type { Built } from '../types'
import { patchOver, SCENE_W, toCells } from './canvas'
import type { Patch, View } from './canvas'
import { HOUSE_CUTS } from './cuts'
import type { Cut } from './cuts'
import { layCut } from './sprites'
import type { Sprites } from './sprites'
import type { Zone } from './towers'

/** A house of the painted village; `index` is its place in cuts.ts. */
type Lot = Cut & { index: number }
/** The tasks that reached production and the house that stands for them: `built` is the newest, `also` the others under the same roof, `number` counts from the month's first. */
export type House = { built: Built; also: readonly Built[]; lot: Lot; number: number }

/** The village grows outwards from the castle's gate. */
const GATE = { x: 555, y: 298 }
/** A house up the hill is as far from the gate as one three times as far along the road. */
const CLIMB = 3
const footOf = ({ y, height }: Cut): number => y + height
const midOf = ({ x, width }: Cut): number => x + width / 2
const wayTo = (lot: Cut): number => Math.hypot(midOf(lot) - GATE.x, (footOf(lot) - GATE.y) * CLIMB)

/** Every house, in the order they are built. */
export const LOTS: readonly Lot[] = HOUSE_CUTS.map((cut, index) => ({ ...cut, index })).sort((a, b) => wayTo(a) - wayTo(b))

const TOP = Math.min(...HOUSE_CUTS.map(c => c.y))
const BOTTOM = Math.max(...HOUSE_CUTS.map(footOf))

export const houseId = (key: string): string => `house:${key}`

/** The houses that stand, the first built nearest the castle. Once every house stands, later tasks move in with the first ones. */
export function housesOf(built: readonly Built[]): House[] {
  const inOrder = [...built].sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1)).map((b, i) => ({ built: b, number: i + 1 }))

  return LOTS.flatMap((lot, i) => {
    const [newest, ...others] = inOrder.filter((_, n) => n % LOTS.length === i).reverse()

    return newest === undefined ? [] : [{ ...newest, also: others.map(o => o.built), lot }]
  })
}

/** The strip of cells the village stands on. */
export const villagePatch = (view: View): Patch | undefined => patchOver(view, 0, TOP, SCENE_W, BOTTOM)

/** Lays the houses over a patch of the painting, the back ones first. */
export function paintHouses(view: View, patch: Patch, houses: readonly House[], sprites: Sprites, out: Uint8Array): void {
  for (const { lot } of [...houses].sort((a, b) => footOf(a.lot) - footOf(b.lot))) layCut(view, patch, lot, sprites.houses[lot.index], out)
}

/** Where the pointer finds each house. */
export function houseZones(view: View, houses: readonly House[]): Zone[] {
  return houses.map(({ built, lot }) => {
    const from = toCells(view, lot.x, lot.y)
    const to = toCells(view, lot.x + lot.width, footOf(lot))

    return { id: houseId(built.key), x0: from.column, y0: from.row, x1: to.column, y1: to.row }
  })
}
