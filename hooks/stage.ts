import { encode, litPixels, paintPatch, patchSize } from './canvas'
import type { Patch, Scene, View } from './canvas'
import { burstPatch, paintBurst } from './fireworks'
import type { Burst } from './fireworks'
import type { Sprites } from './sprites'
import { FLICKER_FRAMES, lightPatch, paintLight, towerZones } from './towers'
import type { Tower, Zone } from './towers'
import { houseZones, paintHouses, villagePatch } from './village'
import type { House } from './village'

/** The painting's pixels and the pictures laid over them. */
export type Art = { scene: Scene; sprites: Sprites }
/** All that stands in the painting at one time. */
export type Stage = { view: View; lit: number; towers: readonly Tower[]; houses: readonly House[] }
/** A part of the painting that is drawn over it as a picture of its own, and what makes it another picture. */
export type Tile = { key: string; patch: Patch; kind: 'village' | 'light' | 'burst' }
export type Rgba = { rgba: string; width: number; height: number }

/** A burst repaints its sky each time: no more often than this many milliseconds. */
export const FRAME_MS = 100
/** A house is small: the pointer finds the nearest one this many cells around it. */
const NEAR_CELLS = 0.6

/** What the kept drawings were made for; another stage starts them anew. */
let madeFor = ''
let litFor = -1
let pixels: Uint8Array | undefined
let grounds = new Map<string, Uint8Array>()
let frames = new Map<string, string>()

export function resetStage(): void {
  madeFor = ''
  litFor = -1
  pixels = undefined
  grounds = new Map()
  frames = new Map()
}

const patchName = ({ column, row, columns, rows }: Patch): string => `${column},${row},${columns},${rows}`

/** The tiles of a stage, those drawn over others last: the village, the lights, the fireworks. */
export function tilesOf({ view, towers, houses }: Stage, bursts: readonly Burst[]): Tile[] {
  const village = houses.length === 0 ? undefined : villagePatch(view)
  const lights = towers.flatMap(t => {
    const patch = lightPatch(view, t)

    return patch === undefined ? [] : [{ key: `light-${t.seat}`, patch, kind: 'light' as const }]
  })
  const sky = bursts.flatMap((b, i) => {
    const patch = burstPatch(view, b)

    return patch === undefined ? [] : [{ key: `burst-${i}`, patch, kind: 'burst' as const }]
  })

  return [...(village === undefined ? [] : [{ key: 'village', patch: village, kind: 'village' as const }]), ...lights, ...sky]
}

export const frameAt = (now: number): number => Math.floor(now / FRAME_MS) % FLICKER_FRAMES

function keepFor(stage: Stage): void {
  const { view, lit, towers, houses } = stage
  const name = JSON.stringify([view, lit, towers, houses.map(h => h.built.key)])
  if (name === madeFor) return
  madeFor = name
  grounds = new Map()
  frames = new Map()
}

/** The painting under a patch with the houses on it: what the lights are painted over. */
function groundOf({ scene, sprites }: Art, stage: Stage, patch: Patch): Uint8Array {
  const name = patchName(patch)
  const kept = grounds.get(name)
  if (kept !== undefined) return kept
  if (pixels === undefined || litFor !== stage.lit) {
    pixels = litPixels(scene, stage.lit)
    litFor = stage.lit
  }
  const ground = paintPatch(scene, pixels, stage.view, patch)
  paintHouses(stage.view, patch, stage.houses, sprites, ground)
  grounds.set(name, ground)

  return ground
}

/** A tile's picture at `now`: every tile shows all that reaches into it, so tiles that overlap agree. `showMs` is how long the fireworks run. */
export function paintTile(art: Art, stage: Stage, tile: Tile, now: number, bursts: readonly Burst[], showMs: number): Rgba {
  keepFor(stage)
  const { view, towers } = stage
  const size = patchSize(view, tile.patch)
  const frame = tile.kind === 'village' ? 0 : frameAt(now)
  const name = `${patchName(tile.patch)}@${frame}`
  const isBurst = tile.kind === 'burst'
  const kept = isBurst ? undefined : frames.get(name)
  if (kept !== undefined) return { rgba: kept, ...size }
  const out = groundOf(art, stage, tile.patch).slice()
  for (const tower of towers) paintLight(view, tile.patch, tower, frame, art.sprites, out)
  if (isBurst) for (const burst of bursts) paintBurst(view, tile.patch, burst, showMs - burst.delay, art.sprites.firework, out)
  const rgba = encode(out)
  if (!isBurst) frames.set(name, rgba)

  return { rgba, ...size }
}

const isIn = (z: Zone, x: number, y: number, by = 0): boolean => x >= z.x0 - by && x <= z.x1 + by && y >= z.y0 - by && y <= z.y1 + by

/** What is under a point of the picture, in cells: a house, else a tower; '' for neither. */
export function zoneAt({ view, towers, houses }: Stage, x: number, y: number): string {
  const away = (z: Zone): number => Math.hypot(x - (z.x0 + z.x1) / 2, (y - (z.y0 + z.y1) / 2) * 2)
  const nearest = (zones: readonly Zone[]): Zone | undefined => [...zones].sort((a, b) => away(a) - away(b))[0]
  const house = nearest(houseZones(view, houses).filter(z => isIn(z, x, y, NEAR_CELLS)))
  // a tower far down its wall is less near than one whose top is beside the pointer: only the columns count
  const tower = [...towerZones(view, towers).filter(z => isIn(z, x, y))].sort((a, b) => Math.abs(x - (a.x0 + a.x1) / 2) - Math.abs(x - (b.x0 + b.x1) / 2))[0]

  return (house ?? tower)?.id ?? ''
}
