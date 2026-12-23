import { addLight, around, patchOver } from './canvas'
import type { Patch, Rgb, View } from './canvas'

/** A rocket: where it bursts in the scene, when after the show began, and which colours. */
export type Burst = { x: number; y: number; delay: number; seed: number }

export const BURST_MS = 1900
const RISE_MS = 380
const SPARKS = 54
const REACH = 118
const TRAIL: ReadonlyArray<{ back: number; light: number }> = [{ back: 0, light: 1 }, { back: 0.05, light: 0.5 }, { back: 0.1, light: 0.22 }]
const COLORS: ReadonlyArray<readonly [Rgb, Rgb]> = [
  [[255, 226, 140], [255, 120, 60]],
  [[180, 226, 255], [96, 150, 255]],
  [[255, 190, 214], [255, 92, 140]],
  [[214, 255, 196], [92, 214, 140]],
]
const SHOW: ReadonlyArray<Omit<Burst, 'seed'>> = [
  { x: 150, y: 112, delay: 0 },
  { x: 900, y: 104, delay: 420 },
  { x: 232, y: 196, delay: 900 },
  { x: 846, y: 210, delay: 1300 },
]

/** The show for a task that reached production. */
export const showOf = (seed: number): Burst[] => SHOW.map((b, i) => ({ ...b, seed: seed + i }))
export const showEnds = (bursts: readonly Burst[]): number => Math.max(0, ...bursts.map(b => b.delay + BURST_MS))

/** The cells a rocket paints in. */
export const burstPatch = (view: View, burst: Burst): Patch | undefined => patchOver(view, burst.x - REACH, burst.y - REACH * 0.8, burst.x + REACH, burst.y + REACH * 0.95)

const noise = (n: number): number => {
  const v = Math.sin(n * 127.1) * 43758.5453

  return v - Math.floor(v)
}

function spark(view: View, patch: Patch, x: number, y: number, size: number, color: Rgb, light: number, out: Uint8Array): void {
  around(view, patch, x, y, size * 2.4, out, (offset, dx, dy) => {
    const d = Math.hypot(dx, dy) / size
    addLight(out, offset, color, light * (d < 1 ? 1 : Math.max(0, 1 - (d - 1) / 1.4) * 0.5))
  })
}

/** Paints a rocket `ms` after its own start: it climbs, bursts into a ring of sparks that slow, fall and go out. */
export function paintBurst(view: View, patch: Patch, burst: Burst, ms: number, out: Uint8Array): void {
  if (ms < 0 || ms > BURST_MS) return
  const [hot, cool] = COLORS[burst.seed % COLORS.length] ?? COLORS[0]!
  if (ms < RISE_MS) {
    const up = ms / RISE_MS
    for (const { back, light } of TRAIL) spark(view, patch, burst.x, burst.y + REACH * 0.9 * (1 - up + back) ** 2, 2.4, hot, light, out)

    return
  }
  const t = (ms - RISE_MS) / (BURST_MS - RISE_MS)
  spark(view, patch, burst.x, burst.y, 14, hot, Math.max(0, 1 - t * 6), out)
  for (let i = 0; i < SPARKS; i += 1) {
    const angle = (i / SPARKS) * 2 * Math.PI + noise(burst.seed + i) * 0.3
    const speed = REACH * (i % 3 === 0 ? 0.5 : 0.82) * (0.85 + 0.3 * noise(burst.seed * 3 + i))
    const isOut = t > 0.75 && noise(i + Math.floor(t * 30)) > 0.55
    for (const { back, light } of TRAIL) {
      const at = Math.max(0, t - back)
      const far = speed * (1 - (1 - at) ** 3)
      const glow = light * (1 - t) ** 0.7 * (isOut ? 0.2 : 1)
      spark(view, patch, burst.x + Math.cos(angle) * far, burst.y + Math.sin(angle) * far + 34 * at * at, 2.2, t < 0.35 ? hot : cool, glow, out)
    }
  }
}
