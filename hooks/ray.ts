import { SCENE_W, dot, glow, noise, pack, patchOver, penOf, smooth } from './canvas'
import type { Patch, Rgb, Scene, View } from './canvas'

/** A window group in the scene: its middle, and the pixels its light changes. */
export type Target = { x: number; y: number; x0: number; y0: number; x1: number; y1: number }

/** When the first spark arrives and the window lights. */
export const ARRIVES_MS = 850
/** The lit window takes over from the dark one in this time. */
const LIGHTS_MS = 220
export const FLARE_MS = 800
export const SPARKS = 22
/** The last spark leaves this long after the first. */
export const SPREAD_MS = 260
export const FLIGHT_MS = ARRIVES_MS - 60
/** Where the light leaves the tree, and how far around it. */
const CROWN = { x: 574, y: 66 }
const CROWN_REACH = { x: 95, y: 26 }
const FLARE = 58
const MARGIN = 26
const GOLD: Rgb = [255, 214, 120]
const WHITE: Rgb = [255, 244, 214]
const GOLD_WORD = pack(GOLD)
const WHITE_WORD = pack(WHITE)
/** Where a ray goes when the painting has no windows to light. */
export const HALL: Target = { x: 520, y: 210, x0: 500, y0: 195, x1: 540, y1: 225 }
/** A spark's tail, as a share of its way, and the points it is drawn with. */
const TAIL = 0.13
const TAIL_POINTS = 14
/** The flare's four beams, in scene pixels. */
const BEAM = 46

const kept = new WeakMap<Scene, Target[]>()

/** Where each window group of the painting is, read from the pixels it changes; made once. */
export function targetsOf(scene: Scene): Target[] {
  const known = kept.get(scene)
  if (known !== undefined) return known
  const targets = scene.steps.map(({ at, length }) => {
    const ends = at.map((a, i) => ({ x: a % SCENE_W, y: Math.floor(a / SCENE_W), n: length[i] ?? 0 }))
    const weight = Math.max(1, ends.reduce((sum, e) => sum + e.n, 0))

    return {
      x: ends.reduce((sum, e) => sum + (e.x + e.n / 2) * e.n, 0) / weight,
      y: ends.reduce((sum, e) => sum + e.y * e.n, 0) / weight,
      x0: ends.reduce((min, e) => Math.min(min, e.x), SCENE_W),
      y0: ends.reduce((min, e) => Math.min(min, e.y), Number.MAX_SAFE_INTEGER),
      x1: ends.reduce((max, e) => Math.max(max, e.x + e.n), 0),
      y1: ends.reduce((max, e) => Math.max(max, e.y + 1), 0),
    }
  })
  kept.set(scene, targets)

  return targets
}

/** The windows a ray goes to: those between `from` and `to`, else the one that lights next. */
export function aimsOf(scene: Scene, from: number, to: number): Target[] {
  const targets = targetsOf(scene)
  const lit = targets.slice(from, to)
  if (lit.length > 0) return lit
  const next = targets[Math.min(to, targets.length - 1)]

  return [next ?? HALL]
}

/** The cells a ray paints in: from the crown to all its windows. */
export function rayPatch(view: View, aims: readonly Target[]): Patch | undefined {
  const x0 = Math.min(CROWN.x - CROWN_REACH.x, ...aims.map(a => Math.min(a.x0, a.x - FLARE)))
  const x1 = Math.max(CROWN.x + CROWN_REACH.x, ...aims.map(a => Math.max(a.x1, a.x + FLARE)))
  const y1 = Math.max(...aims.map(a => Math.max(a.y1, a.y + FLARE)))

  return patchOver(view, x0 - MARGIN, CROWN.y - CROWN_REACH.y - MARGIN, x1 + MARGIN, y1)
}

/** How much of the newly lit windows shows `ms` after the ray began. */
export const litShare = (ms: number): number => smooth(ARRIVES_MS - 40, ARRIVES_MS - 40 + LIGHTS_MS, ms)

/** Where a spark is at `u` of its way: it swings out to its own side, then falls in faster and faster. */
export function wayOf(n: number, aim: Pick<Target, 'x' | 'y'>): (u: number) => { x: number; y: number } {
  const start = { x: CROWN.x + (noise(n) - 0.5) * 2 * CROWN_REACH.x, y: CROWN.y + (noise(n + 0.37) - 0.5) * 2 * CROWN_REACH.y }
  const bend = { x: (start.x + aim.x) / 2 + (noise(n + 0.71) - 0.5) * 110, y: Math.min(start.y, aim.y) + (noise(n + 0.13) - 0.3) * 50 }

  return u => {
    const e = u * u * (2.2 - 1.2 * u)
    const at = (from: number, by: number, to: number): number => (1 - e) ** 2 * from + 2 * e * (1 - e) * by + e * e * to

    return { x: at(start.x, bend.x, aim.x), y: at(start.y, bend.y, aim.y) }
  }
}

/** The window flares: a soft light, a white heart, and four thin beams that shrink. */
function paintFlare(view: View, patch: Patch, aim: Target, left: number, strength: number, out: Uint8Array): void {
  glow(view, patch, aim.x, aim.y, FLARE, GOLD, strength * left, out)
  glow(view, patch, aim.x, aim.y, 16, WHITE, Math.min(1, 1.4 * left * strength), out)
  const pen = penOf(view, patch, out)
  const step = 0.6 / view.scale
  for (let d = step; d < BEAM * (0.4 + 0.6 * left); d += step) {
    const light = left * strength * (1 - d / BEAM) ** 2
    for (const [dx, dy] of [[d, 0], [-d, 0], [0, d], [0, -d]] as const) dot(pen, aim.x + dx, aim.y + dy, WHITE_WORD, light)
  }
}

/** Sparks from the tree that fall into the windows, and the flare when they arrive. `isLighting` is false for a window that only glows and dims. */
export function paintRay(view: View, patch: Patch, aims: readonly Target[], isLighting: boolean, seed: number, ms: number, out: Uint8Array): void {
  if (ms < 0) return
  const pen = penOf(view, patch, out)
  for (let i = 0; i < SPARKS; i += 1) {
    const n = seed * 31 + i
    const at = wayOf(n, aims[i % aims.length]!)
    const t = (ms - noise(n + 0.53) * SPREAD_MS) / FLIGHT_MS
    if (t <= 0 || t >= 1 + TAIL) continue
    for (let k = 0; k < TAIL_POINTS; k += 1) {
      const u = t - (k / TAIL_POINTS) * TAIL
      if (u <= 0 || u >= 1) continue
      const { x, y } = at(u)
      const light = (1 - k / TAIL_POINTS) ** 1.5 * smooth(0, 0.12, u)
      dot(pen, x, y, k < 2 ? WHITE_WORD : GOLD_WORD, light)
      if (k === 0) glow(view, patch, x, y, 11, GOLD, 0.9 * light, out)
    }
  }
  const after = ms - ARRIVES_MS
  if (after < 0 || after > FLARE_MS) return
  for (const aim of aims) paintFlare(view, patch, aim, (1 - after / FLARE_MS) ** 2, isLighting ? 1 : 0.55, out)
}
