import type { Omen } from '../types'
import { FULL, SCENE_W, blend, clamp01, dot, glow, mixed, noise, pack, patchOver, patchSize, penOf, smooth, wordsOf } from './canvas'
import type { Patch, Pen, Rgb, View } from './canvas'

/** A part of the sky beside the tree, in scene pixels; `open` is the side that ends at the picture's edge. */
type Area = { x0: number; y0: number; x1: number; y1: number; open: 'left' | 'right' }

export const NO_OMEN: Omen = { leaves: 0, isEmber: false, stormAt: 0, clearedAt: 0 }

/** Where leaves fall: under the ends of the crown, clear of the knight. */
export const LANES: readonly Area[] = [{ x0: 262, y0: 46, x1: 352, y1: 188, open: 'left' }, { x0: 716, y0: 74, x1: 872, y1: 212, open: 'right' }]
/** Where a storm stands: the sky on both sides, clear of the tree and of the towers' fires. */
export const SKIES: readonly Area[] = [{ x0: 0, y0: 0, x1: 330, y1: 214, open: 'left' }, { x0: 760, y0: 0, x1: SCENE_W, y1: 214, open: 'right' }]

export const LEAVES: readonly number[] = [0, 4, 9, 18]
const GOLD = pack([255, 206, 104])
const PALE = pack([255, 236, 178])
const EMBER: Rgb = [255, 92, 34]
const EMBER_WORD = pack([255, 110, 48])
const EMBER_CORE = pack([255, 196, 112])

/** A storm comes in this time, goes in this time, and rains this long before it stands still. */
export const COMES_MS = 1400
export const CLEARS_MS = 2200
export const RAINS_MS = 45_000
export const RAIN_ENDS_MS = 4000
const RAIN = pack([176, 198, 228])
const DROPS = 70
const DROP_LENGTH = 20
const DROP_SPEED = 0.62
const DROP_SLANT = 0.22
const CLOUD = pack([15, 18, 30])
/** One bolt a side in this time; a flash is one short light, far below three a second. */
export const BOLT_EVERY_MS = 5200
export const BOLT_MS = 420
const BOLT = pack([214, 226, 255])
/** How much of a lightning's light the clouds take. */
const FLASH = 0.55
const BOLT_PARTS = 9

/** How strong a storm is at `now`, 0 to 1. */
export function stormLevel({ stormAt, clearedAt }: Omen, now: number, isMoving = true): number {
  if (stormAt === 0) return 0
  if (!isMoving) return clearedAt === 0 ? 1 : 0

  return smooth(0, COMES_MS, now - stormAt) * (clearedAt === 0 ? 1 : 1 - smooth(0, CLEARS_MS, now - clearedAt))
}

/** Whether the sky still changes: leaves fall, it rains, or the storm goes. */
export const isSkyMoving = (omen: Omen, now: number): boolean => omen.leaves > 0 || (omen.stormAt !== 0 && (now - omen.stormAt < RAINS_MS || (omen.clearedAt !== 0 && now - omen.clearedAt < CLEARS_MS)))

/** The signs in the sky, and whether the dragon stands on the right: no leaves fall there then. */
export type Signs = Omen & { hasDragon?: boolean }
const lanesOf = ({ hasDragon }: Signs): readonly Area[] => (hasDragon === true ? LANES.slice(0, 1) : LANES)
const areasOf = (omen: Signs): readonly Area[] => (omen.stormAt !== 0 ? SKIES : omen.leaves > 0 ? lanesOf(omen) : [])

/** The cells the sky's signs paint in: none on a quiet day. */
export function skyPatches(view: View, omen: Signs): Patch[] {
  return areasOf(omen).flatMap(a => patchOver(view, a.x0, a.y0, a.x1, a.y1) ?? [])
}

/** Per patch its ground on a quiet day, under the storm, and with lightning in the clouds. */
type Weather = { calm: Uint8Array; stormy: Uint8Array; flashed: Uint8Array }
let kept = new Map<string, Weather>()
export function resetSky(): void {
  kept = new Map()
}

/** A patch of clouds: soft noise between the points of a grid. */
function cloud(x: number, y: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = smooth(0, 1, x - xi)
  const fy = smooth(0, 1, y - yi)
  const at = (i: number, j: number): number => noise(i * 1.7 + j * 57.3)

  return (at(xi, yi) * (1 - fx) + at(xi + 1, yi) * fx) * (1 - fy) + (at(xi, yi + 1) * (1 - fx) + at(xi + 1, yi + 1) * fx) * fy
}

/** How deep in an area a point is: 0 at the sides that end inside the picture, 1 well within. */
function depth({ x0, x1, y1, open }: Area, x: number, y: number): number {
  const inner = open === 'left' ? x1 - x : x - x0

  return smooth(0, 120, inner) * smooth(0, 90, y1 - y)
}

/** Clouds are soft: they are worked out once for a square of this many pixels. */
const CLOUD_CELL = 3

/** Per square of pixels how much of the sky the clouds cover there. The squares are counted from the box's corner, so that tiles that overlap agree; `offX` and `offY` are how far into its first square a patch begins. */
function shadeOf(view: View, patch: Patch): { shade: Float32Array; across: number; offX: number; offY: number } {
  const { width, height } = patchSize(view, patch)
  const [left, top] = [Math.round(patch.column * view.cellW), Math.round(patch.row * view.cellH)]
  const [offX, offY] = [left % CLOUD_CELL, top % CLOUD_CELL]
  const across = Math.ceil((width + offX) / CLOUD_CELL)
  const down = Math.ceil((height + offY) / CLOUD_CELL)
  const shade = new Float32Array(across * down)
  for (let j = 0; j < down; j += 1) {
    const y = ((j + 0.5) * CLOUD_CELL + top - offY - view.top) / view.scale
    for (let i = 0; i < across; i += 1) {
      const x = ((i + 0.5) * CLOUD_CELL + left - offX - view.left) / view.scale
      const inside = Math.max(depth(SKIES[0]!, x, y), depth(SKIES[1]!, x, y))
      if (inside > 0) shade[j * across + i] = inside * (0.46 + 0.3 * cloud(x / 70, y / 26) + 0.16 * cloud(x / 26 + 9, y / 11))
    }
  }

  return { shade, across, offX, offY }
}

function weatherOf(view: View, patch: Patch, calm: Uint8Array): Weather {
  const name = [patch.column, patch.row, patch.columns, patch.rows, view.scale].join()
  const known = kept.get(name)
  if (known?.calm === calm) return known
  const { width } = patchSize(view, patch)
  const { shade, across, offX, offY } = shadeOf(view, patch)
  const stormy = calm.slice()
  const flashed = calm.slice()
  const [dark, bright] = [wordsOf(stormy), wordsOf(flashed)]
  for (let i = 0; i < dark.length; i += 1) {
    const share = shade[((((i / width) | 0) + offY) / CLOUD_CELL | 0) * across + (((i % width) + offX) / CLOUD_CELL | 0)]!
    if (share === 0 || dark[i] === 0) continue
    dark[i] = mixed(dark[i]!, CLOUD, (share * FULL) | 0)
    bright[i] = mixed(dark[i]!, BOLT, (share * FLASH * FULL) | 0)
  }
  const made = { calm, stormy, flashed }
  kept.set(name, made)

  return made
}

function paintRain(pen: Pen, area: Area, now: number, amount: number): void {
  const tall = area.y1 - area.y0 + DROP_LENGTH
  const step = Math.max(1, 1 / pen.scale)
  for (let i = 0; i < DROPS; i += 1) {
    const run = (now * DROP_SPEED * (0.8 + 0.4 * noise(i))) / tall + noise(i + 0.5)
    const lap = Math.floor(run)
    const y = area.y0 + (run - lap) * tall
    const x = area.x0 + noise(i * 3.1 + lap) * (area.x1 - area.x0)
    const light = amount * 0.42 * depth(area, x, y)
    if (light > 0) for (let back = 0; back < DROP_LENGTH; back += step) dot(pen, x + back * DROP_SLANT, y - back, RAIN, light * (1 - back / DROP_LENGTH))
  }
}

/** A bolt's age in a side's own rhythm, and which one it is; undefined between two. */
function boltOf(side: number, since: number): { age: number; seed: number } | undefined {
  const at = since - 900 - side * 2300
  if (at < 0) return undefined
  const lap = Math.floor(at / BOLT_EVERY_MS)
  const age = at - lap * BOLT_EVERY_MS

  return age < BOLT_MS ? { age, seed: lap * 13 + side * 5 + 3 } : undefined
}

function paintBolt(pen: Pen, area: Area, { age, seed }: { age: number; seed: number }): void {
  const light = (1 - age / BOLT_MS) ** 1.5
  const step = Math.max(0.5, 0.7 / pen.scale)
  const draw = (from: { x: number; y: number }, parts: number, lean: number, strength: number, n: number): void => {
    let { x, y } = from
    for (let i = 0; i < parts; i += 1) {
      const nx = x + (noise(n + i * 1.3) - 0.5 + lean) * 34
      const ny = y + 11 + noise(n + i * 2.1) * 10
      const long = Math.hypot(nx - x, ny - y)
      for (let d = 0; d < long; d += step) {
        const px = x + ((nx - x) * d) / long
        const py = y + ((ny - y) * d) / long
        const dim = light * strength * smooth(0, 40, area.y1 - py)
        dot(pen, px, py, BOLT, dim)
        for (const [ox, oy] of [[1.6, 0], [-1.6, 0], [0, 1.6], [3.4, 0], [-3.4, 0]] as const) dot(pen, px + ox, py + oy, BOLT, dim * (Math.abs(ox) > 2 ? 0.1 : 0.24))
      }
      if (i === 3 && strength === 1) draw({ x: nx, y: ny }, 4, lean > 0 ? -0.5 : 0.5, 0.5, n + 40)
      x = nx
      y = ny
    }
  }
  const wide = area.x1 - area.x0
  draw({ x: area.x0 + wide * (area.open === 'left' ? 0.18 : 0.42) + wide * 0.4 * noise(seed), y: area.y0 }, BOLT_PARTS, (noise(seed + 7) - 0.5) * 0.4, 1, seed * 17)
}

/** One leaf at a point: a small slanted stroke that turns as it falls. */
export function paintLeaf(pen: Pen, x: number, y: number, turn: number, size: number, light: number, isEmber: boolean): void {
  const step = Math.max(0.5, 0.7 / pen.scale)
  const flat = Math.cos(turn)
  const long = size * (0.55 + 0.45 * Math.abs(flat))
  const color = isEmber ? EMBER_WORD : flat > 0.55 ? PALE : GOLD
  const [cos, sin] = [Math.cos(turn * 0.6), Math.sin(turn * 0.6)]
  // widest in the middle, a point at each end
  for (const side of isEmber ? [0] : [-0.8, 0, 0.8]) {
    for (let d = -long; d <= long; d += side === 0 ? step : 1.5 * step) {
      const off = side * (1 - (d / long) ** 2)
      dot(pen, x + d * cos - off * sin, y + (d * sin + off * cos) * 0.8, color, light * (side === 0 ? 1 : 0.6))
    }
  }
  if (isEmber) dot(pen, x, y, EMBER_CORE, light)
}

/** The leaves of one lane that fall now: where each is, how far it has turned, how large and how bright. */
function leavesOf(lane: Area, omen: Omen, now: number, side: number) {
  const wide = lane.x1 - lane.x0
  const drift = lane.open === 'left' ? -1 : 1

  return Array.from({ length: LEAVES[omen.leaves] ?? 0 }, (_, i) => {
    const n = i * 7.7 + side * 101
    const run = now / (5200 + 2600 * noise(n)) + noise(n + 0.4)
    const lap = Math.floor(run)
    const t = run - lap
    const flicker = omen.isEmber ? 0.65 + 0.35 * Math.sin(now / 130 + n) : 1

    return {
      x: lane.x0 + wide * (0.14 + 0.62 * noise(n + lap * 3.3)) + drift * t * 14 + Math.sin(t * 9 + n) * 9,
      y: lane.y0 + t * (lane.y1 - lane.y0),
      turn: t * 11 + n,
      size: 3.2 + 1.6 * noise(n + 0.9),
      light: smooth(0, 0.12, t) * (1 - smooth(0.8, 1, t)) * 0.95 * flicker,
    }
  })
}

/** Which side of the tree a patch is on. */
const sideOf = (view: View, patch: Patch): 0 | 1 => ((patch.column + patch.columns / 2) * view.cellW - view.left < (SCENE_W / 2) * view.scale ? 0 : 1)

/** A new picture of a patch under the sky's signs: the clouds over `calm`, then rain, lightning and leaves. Without motion only the clouds. */
export function skyOver(view: View, patch: Patch, omen: Signs, now: number, isMoving: boolean, calm: Uint8Array): Uint8Array {
  const level = stormLevel(omen, now, isMoving)
  const since = now - omen.stormAt
  const wet = isMoving && level > 0 ? level * clamp01((RAINS_MS - since) / RAIN_ENDS_MS) : 0
  const side = sideOf(view, patch)
  const bolt = wet < 1 ? undefined : boltOf(side, since)
  const { stormy, flashed } = level > 0 ? weatherOf(view, patch, calm) : { stormy: calm, flashed: calm }
  const out = bolt === undefined ? blend(calm, stormy, Math.round(level * FULL)) : blend(stormy, flashed, Math.round((1 - bolt.age / BOLT_MS) ** 2 * FULL))
  const pen = penOf(view, patch, out)
  if (wet > 0) paintRain(pen, SKIES[side]!, now, wet)
  if (bolt !== undefined) paintBolt(pen, SKIES[side]!, bolt)
  const lane = lanesOf(omen)[side]
  if (!isMoving || omen.leaves === 0 || lane === undefined) return out
  for (const { x, y, turn, size, light } of leavesOf(lane, omen, now, side)) {
    if (omen.isEmber) glow(view, patch, x, y, 8, EMBER, 0.7 * light, out)
    paintLeaf(pen, x, y, turn, size, light, omen.isEmber)
  }

  return out
}
