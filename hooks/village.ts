import type { Built } from '../types'
import { addLight, around, cover, patchOver, SCENE_H, SCENE_W, toCells } from './canvas'
import type { Patch, Rgb, View } from './canvas'
import type { Zone } from './towers'

type Lot = { x: number; y: number; size: number }
/** A task that reached production and the lot its house stands on; `number` counts from the month's first. */
export type House = { built: Built; lot: Lot; number: number }

/** Rows of lots on the dark hills, from the back to the front: the foot of the houses, their width, and the stretches they stand on. */
const TERRACES: ReadonlyArray<{ y: number; size: number; step: number; spans: ReadonlyArray<readonly [number, number]> }> = [
  { y: 334, size: 21, step: 31, spans: [[24, 116], [934, 1028]] },
  { y: 351, size: 23, step: 33, spans: [[14, 180], [858, 1024]] },
  { y: 370, size: 26, step: 36, spans: [[30, 400], [720, 1016]] },
  { y: 391, size: 29, step: 39, spans: [[16, 470], [660, 1030]] },
]
/** The village grows outwards from the foot of the castle's road. */
const CENTRE = { x: 540, y: 372 }
const JITTER = 5
/** The picture's rows from here down are painted anew when the village grows. */
const VILLAGE_TOP = 306
const CARD: Rgb = [23, 29, 39]
/** Where the painting begins to fade into the pane; the houses fade less, or the front rows would be lost. */
const FADE_TOP = SCENE_H * 0.7
const FADE_MOST = 0.38
const WALLS: readonly Rgb[] = [[74, 60, 62], [84, 66, 56], [66, 62, 74]]
const ROOFS: readonly Rgb[] = [[146, 82, 58], [124, 70, 64], [112, 84, 92]]
const WINDOW: Rgb = [255, 214, 120]
const WINDOW_GLOW: Rgb = [255, 150, 50]

const jitter = (n: number): number => (((n * 7919) % 101) / 100 - 0.5) * 2 * JITTER

/** Every lot, in the order they are built on. */
export const LOTS: readonly Lot[] = TERRACES.flatMap(({ y, size, step, spans }) =>
  spans.flatMap(([from, to]) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => ({ x: from + i * step + jitter(from + i), y: y + jitter(y + i) / 2, size }))),
).sort((a, b) => Math.hypot(a.x - CENTRE.x, (a.y - CENTRE.y) * 3) - Math.hypot(b.x - CENTRE.x, (b.y - CENTRE.y) * 3))

export const houseId = (key: string): string => `house:${key}`

/** The houses that stand, the first built nearest the castle; tasks past the last lot have none. */
export function housesOf(built: readonly Built[]): House[] {
  return [...built].sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1)).flatMap((b, i) => {
    const lot = LOTS[i]

    return lot === undefined ? [] : [{ built: b, lot, number: i + 1 }]
  })
}

/** The strip of cells the village stands on. */
export const villagePatch = (view: View): Patch | undefined => patchOver(view, 0, VILLAGE_TOP, SCENE_W, SCENE_H)

/** The colour of a house at a point of it: `x` -0.5 to 0.5 across, `y` 0 at the foot to 1 at the ridge; undefined beside it. */
function houseColor(x: number, y: number, kind: number): Rgb | undefined {
  const side = Math.abs(x)
  if (y >= 0 && y < 0.52 && side < 0.38) {
    const isWindow = y > 0.16 && y < 0.38 && (kind === 1 ? side > 0.08 && side < 0.25 : side < 0.1)

    return isWindow ? WINDOW : WALLS[kind]
  }
  if (y >= 0.46 && y < 1 && side < 0.52 * (1 - (y - 0.46) / 0.54)) return ROOFS[kind]

  return kind === 2 && x > 0.14 && x < 0.26 && y > 0.6 && y < 1 ? WALLS[0] : undefined
}

/** Paints the houses over a patch of the painting, the back ones first. */
export function paintHouses(view: View, patch: Patch, houses: readonly House[], out: Uint8Array): void {
  const quarter = 0.25 / view.scale
  for (const { lot, number } of [...houses].sort((a, b) => a.lot.y - b.lot.y)) {
    const kind = number % WALLS.length
    const fade = Math.max(0, (lot.y - FADE_TOP) / (SCENE_H - FADE_TOP)) * FADE_MOST
    around(view, patch, lot.x, lot.y - lot.size * 0.3, lot.size, out, (offset, dx, dy) => {
      const near = Math.max(0, 1 - Math.hypot(dx, dy) / lot.size)
      addLight(out, offset, WINDOW_GLOW, near * near * 0.4)
    })
    around(view, patch, lot.x, lot.y - lot.size / 2, lot.size * 0.62, out, (offset, dx, dy) => {
      // four samples a pixel: a house is a dozen pixels wide
      for (const [sx, sy] of [[-quarter, -quarter], [quarter, -quarter], [-quarter, quarter], [quarter, quarter]] as const) {
        const color = houseColor((dx + sx) / lot.size, 0.5 - (dy + sy) / lot.size, kind)
        if (color === undefined) continue
        const share = color === WINDOW ? fade / 2 : fade
        cover(out, offset, [0, 1, 2].map(c => color[c]! * (1 - share) + CARD[c]! * share) as unknown as Rgb, 0.36)
      }
    })
  }
}

/** Where the pointer finds each house. */
export function houseZones(view: View, houses: readonly House[]): Zone[] {
  return houses.map(({ built, lot }) => {
    const from = toCells(view, lot.x - lot.size * 0.6, lot.y - lot.size * 1.1)
    const to = toCells(view, lot.x + lot.size * 0.6, lot.y + lot.size * 0.15)

    return { id: houseId(built.key), x0: from.column, y0: from.row, x1: to.column, y1: to.row }
  })
}
