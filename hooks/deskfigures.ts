import { SCENE_H, SCENE_W } from './canvas'
import { SWING, placeAt } from './champion'
import { FIGURES } from './figures'
import type { FigureName } from './figures'

/** What a sheet of assets/desk shows of a figure: its breath, a blow, or the embers that take it. */
export type SheetKind = 'idle' | 'strike' | 'fade'
/** How far the breath carries a wing beyond the figure at rest. */
const BREATH_REACH = 4

/** The part of the scene one frame of a sheet shows, in whole scene pixels. */
export function areaOf(name: FigureName, kind: SheetKind): { x: number; y: number; width: number; height: number } {
  const place = placeAt(name, name === 'boss' ? 'right' : 'left')
  const reach = kind === 'strike' ? SWING : { left: BREATH_REACH, right: BREATH_REACH }
  const x = Math.max(0, Math.floor(place.x - reach.left))
  const y = Math.floor(place.y)

  return { x, y, width: Math.min(SCENE_W, Math.ceil(place.x + FIGURES[name].width + reach.right)) - x, height: Math.min(SCENE_H, Math.ceil(place.y + place.height)) - y }
}
