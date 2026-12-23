import { addLight, around, patchOver } from './canvas'
import type { Patch, Rgb, View } from './canvas'
import { FIREWORK_SIZE } from './cuts'
import { shineFirework } from './sprites'

/** A rocket: where it bursts in the scene, when after the show began, and which colours. */
export type Burst = { x: number; y: number; delay: number; seed: number }

export const BURST_MS = 2100
const RISE_MS = 380
const REACH = 88
/** How far a burst sinks while it goes out. */
const FALL = 22
const TRAIL: ReadonlyArray<{ back: number; light: number }> = [{ back: 0, light: 1 }, { back: 0.05, light: 0.5 }, { back: 0.1, light: 0.22 }]
/** The colours of the four painted fireworks: gold, amber, teal, rose. */
const COLORS: readonly Rgb[] = [[255, 214, 120], [255, 150, 62], [112, 235, 206], [255, 172, 188]]
/** The sky on both sides of the tree. */
const SHOW: ReadonlyArray<Omit<Burst, 'seed'>> = [
  { x: 136, y: 110, delay: 0 },
  { x: 926, y: 102, delay: 600 },
  { x: 236, y: 150, delay: 1250 },
  { x: 838, y: 160, delay: 1850 },
]
/** The rays of a dying firework, and the parts of a ray, that go out one by one. */
const RAYS = 60
const RAY_PARTS = 5
/** The share of a burst's time after which its rays begin to go out. */
const DYING = 0.55

/** The show for a task that reached production. */
export const showOf = (seed: number): Burst[] => SHOW.map((b, i) => ({ ...b, seed: seed + i }))
export const showEnds = (bursts: readonly Burst[]): number => Math.max(0, ...bursts.map(b => b.delay + BURST_MS))

/** The cells a rocket paints in. */
export const burstPatch = (view: View, burst: Burst): Patch | undefined => patchOver(view, burst.x - REACH, burst.y - REACH, burst.x + REACH, burst.y + REACH + FALL)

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

/** For each pixel of the painted firework the part of a ray it belongs to; made once, at the first burst that dies. */
let emberMap: Uint16Array | undefined

function embersMap(): Uint16Array {
  const half = FIREWORK_SIZE / 2
  emberMap ??= Uint16Array.from({ length: FIREWORK_SIZE * FIREWORK_SIZE }, (_, i) => {
    const x = (i % FIREWORK_SIZE) - half
    const y = Math.floor(i / FIREWORK_SIZE) - half
    const ray = Math.min(RAYS - 1, Math.floor(((Math.atan2(y, x) / Math.PI + 1) / 2) * RAYS))
    const part = Math.min(RAY_PARTS - 1, Math.floor((Math.hypot(x, y) / half) * RAY_PARTS))

    return ray * RAY_PARTS + part
  })

  return emberMap
}

/** How bright each part of each ray is: `share` of them still burn. */
const embersAt = (beat: number, share: number): number[] => Array.from({ length: RAYS * RAY_PARTS }, (_, i) => (noise(i * 17 + beat) < share ? 1 : 0.3))

/** Paints a rocket `ms` after its own start: it climbs, opens into the painted firework, sinks and goes out. */
export function paintBurst(view: View, patch: Patch, burst: Burst, ms: number, firework: Uint8Array, out: Uint8Array): void {
  if (ms < 0 || ms > BURST_MS) return
  const color = COLORS[burst.seed % COLORS.length] ?? COLORS[0]!
  if (ms < RISE_MS) {
    const up = ms / RISE_MS
    for (const { back, light } of TRAIL) spark(view, patch, burst.x, burst.y + REACH * 0.9 * (1 - up + back) ** 2, 2.4, color, light, out)

    return
  }
  const t = (ms - RISE_MS) / (BURST_MS - RISE_MS)
  const reach = REACH * (0.12 + 0.88 * (1 - (1 - t) ** 3))
  const fade = Math.min(1, (1 - t) * 1.5) ** 1.3
  const light = 1.25 * fade
  const lights = t < DYING ? undefined : embersAt(burst.seed + Math.floor(t * 24), 1 - (t - DYING) * 1.6).map(share => share * light)
  spark(view, patch, burst.x, burst.y, 14, color, Math.max(0, 1 - t * 6), out)
  shineFirework(view, patch, { x: burst.x, y: burst.y + FALL * t * t }, reach, firework, color, lights === undefined ? light : { map: embersMap(), lights }, out)
}
