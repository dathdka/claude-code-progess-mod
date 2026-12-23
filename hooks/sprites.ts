import { cover, patchSize } from './canvas'
import type { Patch, Rgb, View } from './canvas'
import { FIRE_CUTS, FIREWORK_SIZE, HOUSE_CUTS, WINDOW_CUTS } from './cuts'
import type { Cut } from './cuts'

const RGBA_BYTES = 4

/** The pictures cut from the paintings, as rgba in the order of cuts.ts, and the firework as one byte of light a pixel. */
export type Sprites = { houses: Uint8Array[]; fires: Uint8Array[]; windows: Uint8Array[]; firework: Uint8Array }
/** How a picture is laid over the painting: how strongly, and from where in it a point is taken, both from its top left in scene pixels. */
export type Laying = { amount?: number; bend?: (x: number, y: number) => readonly [number, number]; headroom?: number }

/** Reads sprites.bin; undefined when its length is not that of the pictures cuts.ts tells of. */
export function parseSprites(bytes: Uint8Array): Sprites | undefined {
  const light = FIREWORK_SIZE * FIREWORK_SIZE
  const sizes = [...HOUSE_CUTS, ...FIRE_CUTS, ...WINDOW_CUTS].map(c => c.width * c.height * RGBA_BYTES)
  if (bytes.length !== sizes.reduce((sum, n) => sum + n, light)) return undefined
  const ends = sizes.reduce<number[]>((all, n) => [...all, (all.at(-1) ?? 0) + n], [])
  const pictures = sizes.map((n, i) => bytes.subarray(ends[i]! - n, ends[i]))
  const fires = HOUSE_CUTS.length
  const windows = fires + FIRE_CUTS.length

  return { houses: pictures.slice(0, fires), fires: pictures.slice(fires, windows), windows: pictures.slice(windows), firework: bytes.subarray(bytes.length - light) }
}

/** The value of one channel between four pixels; outside the picture there is nothing. */
function sample(pixels: Uint8Array, width: number, height: number, bytes: number, channel: number, x: number, y: number): number {
  const x0 = Math.floor(x - 0.5)
  const y0 = Math.floor(y - 0.5)
  const fx = x - 0.5 - x0
  const fy = y - 0.5 - y0
  const at = (px: number, py: number): number => (px < 0 || py < 0 || px >= width || py >= height ? 0 : pixels[(py * width + px) * bytes + channel]!)

  return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy
}

/** Calls `paint` for each painted pixel of the patch inside a scene rectangle, with its offset in bytes and its place from the rectangle's top left. */
function inside(view: View, patch: Patch, { x, y, width, height }: Cut, out: Uint8Array, paint: (offset: number, dx: number, dy: number) => void): void {
  const size = patchSize(view, patch)
  const ox = view.left - patch.column * view.cellW
  const oy = view.top - patch.row * view.cellH
  const x0 = Math.max(0, Math.floor(ox + x * view.scale))
  const x1 = Math.min(size.width - 1, Math.ceil(ox + (x + width) * view.scale))
  const y0 = Math.max(0, Math.floor(oy + y * view.scale))
  const y1 = Math.min(size.height - 1, Math.ceil(oy + (y + height) * view.scale))
  for (let py = y0; py <= y1; py += 1) {
    for (let px = x0; px <= x1; px += 1) {
      const offset = (py * size.width + px) * RGBA_BYTES
      if (out[offset + 3] !== 0) paint(offset, (px + 0.5 - ox) / view.scale - x, (py + 0.5 - oy) / view.scale - y)
    }
  }
}

/** Lays a cut picture over a patch of the painting. `headroom` is how far above its top a bent picture may reach. */
export function layCut(view: View, patch: Patch, cut: Cut, pixels: Uint8Array | undefined, out: Uint8Array, { amount = 1, bend, headroom = 0 }: Laying = {}): void {
  if (pixels === undefined) return
  const area = { ...cut, y: cut.y - headroom, height: cut.height + headroom }
  inside(view, patch, area, out, (offset, dx, dy) => {
    const [x, y] = bend === undefined ? [dx, dy] : bend(dx, dy - headroom)
    const take = (channel: number): number => sample(pixels, cut.width, cut.height, RGBA_BYTES, channel, x, y)
    const alpha = take(3)
    if (alpha > 0) cover(out, offset, [take(0), take(1), take(2)], (alpha / 255) * amount)
  })
}

/** Less light than this is not seen. */
const MIN_GLOW = 0.02

/** How bright the firework is: the same all over, or by the part that `map` gives each of its pixels. */
export type Shine = number | { map: Uint16Array; lights: readonly number[] }

/** Shines the firework over a patch: `reach` is its radius in scene pixels. */
export function shineFirework(view: View, patch: Patch, centre: { x: number; y: number }, reach: number, firework: Uint8Array, color: Rgb, shine: Shine, out: Uint8Array): void {
  const zoom = FIREWORK_SIZE / (2 * reach)
  const last = FIREWORK_SIZE - 1.001
  const [red, green, blue] = color
  const all = typeof shine === 'number' ? shine : 0
  const map = typeof shine === 'number' ? undefined : shine.map
  const lights = typeof shine === 'number' ? [] : shine.lights
  inside(view, patch, { x: centre.x - reach, y: centre.y - reach, width: 2 * reach, height: 2 * reach }, out, (offset, dx, dy) => {
    // written out, not built from `sample` and `addLight`: four of these are painted ten times a second
    const u = Math.min(last, Math.max(0, dx * zoom - 0.5))
    const v = Math.min(last, Math.max(0, dy * zoom - 0.5))
    const x = u | 0
    const y = v | 0
    const at = y * FIREWORK_SIZE + x
    const fx = u - x
    const fy = v - y
    const bright = ((firework[at]! * (1 - fx) + firework[at + 1]! * fx) * (1 - fy) + (firework[at + FIREWORK_SIZE]! * (1 - fx) + firework[at + FIREWORK_SIZE + 1]! * fx) * fy) / 255
    if (bright < MIN_GLOW) return
    const glow = Math.min(1, bright * (map === undefined ? all : (lights[map[at]!] ?? 0)))
    // the brightest points burn white
    const white = 1 - glow * glow * glow * glow * 0.6
    out[offset] = 255 - (255 - out[offset]!) * (1 - (red / 255) * glow) * white
    out[offset + 1] = 255 - (255 - out[offset + 1]!) * (1 - (green / 255) * glow) * white
    out[offset + 2] = 255 - (255 - out[offset + 2]!) * (1 - (blue / 255) * glow) * white
  })
}
