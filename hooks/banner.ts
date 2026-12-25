import { FULL, SCENE_W, mixed, pack, patchOver, patchSize, smooth, wordsOf } from './canvas'
import type { Patch, View } from './canvas'

/** The letters of a title with their glow, one byte of light a pixel, in scene pixels. */
export type Title = { width: number; height: number; light: Uint8Array }
/** In the order of tools/gen-titles.py. */
export const TITLES = ['felled', 'awaken', 'pact', 'rise'] as const
export type TitleName = (typeof TITLES)[number]

const HEAD_BYTES = 4
/** Where the titles stand: their middle, and half the height of the dark band behind them. */
export const BAND = { y: 300, reach: 62 }
const DARKNESS = 0.74
const GOLD = pack([255, 214, 128])

/** Reads titles.bin; undefined when it is not what the generator writes. */
export function parseTitles(bytes: Uint8Array): Title[] | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const titles: Title[] = []
  let at = 0
  while (at + HEAD_BYTES <= bytes.length) {
    const width = view.getUint16(at, true)
    const height = view.getUint16(at + 2, true)
    const from = at + HEAD_BYTES
    at = from + width * height
    if (at === from || at > bytes.length) return undefined
    titles.push({ width, height, light: bytes.subarray(from, at) })
  }

  return at === bytes.length && titles.length === TITLES.length ? titles : undefined
}

export const bandPatch = (view: View): Patch | undefined => patchOver(view, 0, BAND.y - BAND.reach, SCENE_W, BAND.y + BAND.reach)

/** Light of a mask at a point, between its four pixels; nothing outside. */
function lightAt({ light, width, height }: Title, u: number, v: number): number {
  const x = Math.floor(u)
  const y = Math.floor(v)
  if (x < 0 || y < 0 || x + 1 >= width || y + 1 >= height) return 0
  const fx = u - x
  const fy = v - y
  const at = y * width + x

  return (light[at]! * (1 - fx) + light[at + 1]! * fx) * (1 - fy) + (light[at + width]! * (1 - fx) + light[at + width + 1]! * fx) * fy
}

/** A title as it lies in a patch: its lit pixels, how strongly each is, and how dark each row of the patch gets. Worked out once a show. */
export type Banner = { pixels: Uint32Array; shares: Uint16Array; rows: Float32Array; width: number }

export function bannerOf(view: View, patch: Patch, title: Title): Banner {
  const { width, height } = patchSize(view, patch)
  const ox = view.left - patch.column * view.cellW
  const oy = view.top - patch.row * view.cellH
  const pixels: number[] = []
  const shares: number[] = []
  const rows = new Float32Array(height)
  const x0 = Math.max(0, Math.floor(ox + ((SCENE_W - title.width) / 2) * view.scale))
  const x1 = Math.min(width, Math.ceil(ox + ((SCENE_W + title.width) / 2) * view.scale))
  for (let py = 0; py < height; py += 1) {
    const dy = (py + 0.5 - oy) / view.scale - BAND.y
    if (Math.abs(dy) < BAND.reach) rows[py] = DARKNESS * (1 - smooth(0.45, 1, Math.abs(dy) / BAND.reach))
    const v = dy + title.height / 2 - 0.5
    if (v < 0 || v >= title.height - 1) continue
    for (let px = x0; px < x1; px += 1) {
      const light = lightAt(title, (px + 0.5 - ox) / view.scale - (SCENE_W - title.width) / 2 - 0.5, v)
      if (light < 6) continue
      pixels.push(py * width + px)
      shares.push(Math.min(FULL, Math.round(light * 1.05)))
    }
  }

  return { pixels: Uint32Array.from(pixels), shares: Uint16Array.from(shares), rows, width }
}

/** The dark band with a golden title on it, `share` 0 to 1 of the way through its time. */
export function paintBanner({ pixels, shares, rows, width }: Banner, share: number, out: Uint8Array): void {
  if (share <= 0 || share >= 1) return
  const words = wordsOf(out)
  const shown = smooth(0, 0.16, share) * (1 - smooth(0.8, 1, share))
  rows.forEach((dark, y) => {
    const left = FULL - Math.round(dark * shown * FULL)
    if (left === FULL) return
    // `mixed` with black, written out: every pixel of the band goes through here in every frame
    for (let i = y * width, end = i + width; i < end; i += 1) {
      const v = words[i]!
      if (v !== 0) words[i] = ((((v & 0xff00ff) * left) >>> 8) & 0xff00ff) | ((((v & 0xff00) * left) >>> 8) & 0xff00) | 0xff000000
    }
  })
  const ink = smooth(0.06, 0.26, share) * (1 - smooth(0.78, 0.96, share))
  for (let i = 0; i < pixels.length; i += 1) {
    const at = pixels[i]!
    if (words[at] !== 0) words[at] = mixed(words[at]!, GOLD, (shares[i]! * ink) | 0)
  }
}
