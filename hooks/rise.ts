import { SCENE_H, clamp01, dot, noise, pack, patchOver, patchSize, penOf, smooth, mixed, wordsOf } from './canvas'
import type { Patch, Rgb, View } from './canvas'

/** The pillar of light a knight rises in, in scene pixels: its middle and half its width. */
export const PILLAR = { x: 112, reach: 112 }
/** The figure changes where the light hides it. */
export const CHANGES_MS = 900
export const RISE_MS = 4600
const FADES_MS = 1500
const SPARKS = 46
const WHITE: Rgb = [255, 250, 232]
/** The brightest the pillar gets: nothing is seen through its core then. */
const CORE = 0.97
const FULL_SHARE = 256

export const risePatch = (view: View): Patch | undefined => patchOver(view, PILLAR.x - PILLAR.reach, 0, PILLAR.x + PILLAR.reach, SCENE_H)

/** How strong the light is: it falls, stands while the figure changes, and thins out. */
export const strengthAt = (ms: number): number => smooth(0, CHANGES_MS * 0.7, ms) * (1 - 0.72 * smooth(CHANGES_MS + 250, CHANGES_MS + 1100, ms)) * (1 - smooth(RISE_MS - FADES_MS, RISE_MS, ms))

/** The pillar over what stands there, and sparks that rise in it. */
export function paintRise(view: View, patch: Patch, color: Rgb, seed: number, ms: number, out: Uint8Array): void {
  const strength = strengthAt(ms)
  if (strength <= 0) return
  const { width, height } = patchSize(view, patch)
  const words = wordsOf(out)
  const ox = view.left - patch.column * view.cellW
  // each column of the pillar is one colour and one share: its soft edge is worked out once a frame
  const narrow = 0.3 + 0.7 * smooth(0, CHANGES_MS, ms)
  const inks = new Uint32Array(width)
  const shares = new Uint16Array(width)
  for (let px = 0; px < width; px += 1) {
    const away = Math.abs((px + 0.5 - ox) / view.scale - PILLAR.x) / (PILLAR.reach * narrow)
    const near = clamp01(1 - away)
    const shimmer = 0.88 + 0.12 * Math.sin(px * 0.31 + ms / 170) * Math.sin(px * 0.13 - ms / 260)
    const light = strength * CORE * smooth(0, 0.75, near) * shimmer
    const white = smooth(0.35, 1, near) * strength
    inks[px] = pack([0, 1, 2].map(c => Math.round(color[c]! + (WHITE[c]! - color[c]!) * white)) as unknown as Rgb)
    shares[px] = Math.round(light * FULL_SHARE)
  }
  for (let y = 0, at = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, at += 1) if (shares[x] !== 0 && words[at] !== 0) words[at] = mixed(words[at]!, inks[x]!, shares[x]!)
  }
  const pen = penOf(view, patch, out)
  const ink = pack(color)
  for (let i = 0; i < SPARKS; i += 1) {
    const n = seed * 5 + i * 3.7
    const t = (ms / (1500 + 900 * noise(n)) + noise(n + 0.3)) % 1
    const x = PILLAR.x + (noise(n + 0.7) - 0.5) * PILLAR.reach * 1.5 + Math.sin(t * 7 + n) * 5
    const y = SCENE_H - 14 - t * (SCENE_H - 60)
    const light = smooth(CHANGES_MS * 0.6, CHANGES_MS, ms) * (1 - smooth(RISE_MS - 700, RISE_MS, ms)) * Math.sin(Math.PI * t)
    for (const [dx, dy] of [[0, 0], [0, 1.2], [0, 2.4]] as const) dot(pen, x + dx, y + dy, ink, light)
  }
}
