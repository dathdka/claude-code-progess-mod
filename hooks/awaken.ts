import { bannerOf, paintBanner } from './banner'
import type { Banner, Title } from './banner'
import { SCENE_H, SCENE_W, clamp01, noise, patchSize, penOf, smooth, wholePatch, wordsOf } from './canvas'
import type { Patch, View } from './canvas'
import { AWAKEN_MS } from './show'
import { paintLeaf } from './sky'

/** The heart of the tree: light, rays and the wave start here. */
export const HEART = { x: 566, y: 84 }
/** The wave leaves the tree at this time and is past the picture's corners at the other. */
export const WAVE_FROM_MS = 500
export const WAVE_TO_MS = 2700
export const FAR = Math.hypot(SCENE_W - HEART.x + 60, SCENE_H)
const WAVE_WIDTH = 46
const RAYS = 13
const LEAF_COUNT = 60
const LEAVES_FROM_MS = 700
/** From here down the painting fades into the pane, and its light with it. */
const FOOT_FROM = 335
/** The light's colour as shares of the channels, and its strength at the last of its steps. */
const GOLD = [1, 0.79, 0.41] as const
const BRIGHTEST = 0.95
const STEPS = 32
/** A pixel's place as one number: its distance from the heart in steps of 4 scene pixels, and its direction. */
const RINGS = 256
const RING = 4
const TURNS = 512
/** When the title begins and ends. */
export const TITLE_FROM_MS = 1300
export const TITLE_TO_MS = AWAKEN_MS - 100

/**
 * The picture made ready, so that a frame is one sum a pixel: `base` as it is without the show, `step` what one step of light
 * adds to each pixel (packed, never past white), `place` where two neighbours lie. `late` are the pixels of windows that light only
 * when the wave has passed them, `dark` and `darkStep` the same of them until then.
 */
export type Ready = { name: string; view: View; base: Uint8Array; step: Uint32Array; place: Uint32Array; late: Uint32Array; dark: Uint32Array; darkStep: Uint32Array; banner: Banner | undefined; rowsDone: number }

let ready: Ready | undefined

export function resetAwaken(): void {
  ready = undefined
}

const nameOf = (view: View): string => JSON.stringify(view)
export const readyFor = (view: View): Ready | undefined => (ready?.name === nameOf(view) ? ready : undefined)

/** Begins to make the picture of this size ready; `addRow` does it a row of cells at a time. */
export function beginReady(view: View): Ready {
  const { width, height } = patchSize(view, wholePatch(view))
  const count = width * height
  ready = { name: nameOf(view), view, base: new Uint8Array(count * 4), step: new Uint32Array(count), place: new Uint32Array(Math.ceil(count / 2)), late: new Uint32Array(0), dark: new Uint32Array(0), darkStep: new Uint32Array(0), banner: undefined, rowsDone: 0 }

  return ready
}

export const isReady = ({ rowsDone, view }: Ready): boolean => rowsDone >= view.rows
/** The next row of cells to make ready. */
export const nextRow = ({ rowsDone, view }: Ready): Patch => ({ column: 0, row: rowsDone, columns: view.columns, rows: 1 })

/** What one step of light adds to a pixel. `grain` 0 to 1 rounds neighbours up in turn, so that no edge shows. */
function stepOf(pixel: number, foot: number, grain: number): number {
  const channel = (at: number, share: number): number => {
    const room = 255 - ((pixel >> at) & 255)

    return Math.min(room / STEPS, ((room * share * BRIGHTEST) / STEPS) * foot + grain) << at
  }

  return channel(0, GOLD[0]) | channel(8, GOLD[1]) | channel(16, GOLD[2])
}

/** The row with as many lines as lie before the next one: where cells have a broken height the last line is told twice, so that none stays clear. */
function filled(row: Uint8Array, width: number, lines: number): Uint8Array {
  const line = width * 4
  if (row.length === 0 || row.length >= lines * line) return row
  const out = new Uint8Array(lines * line)
  out.set(row)
  for (let at = row.length; at < out.length; at += line) out.set(row.subarray(row.length - line), at)

  return out
}

/** One more row: `lit` is its picture now, `before` that with the windows still dark. */
export function addRow(to: Ready, lit: Uint8Array, before: Uint8Array): void {
  const { view } = to
  const { width } = patchSize(view, wholePatch(view))
  const from = Math.round(to.rowsDone * view.cellH) * width
  const lines = Math.round((to.rowsDone + 1) * view.cellH) - Math.round(to.rowsDone * view.cellH)
  const whole = filled(lit, width, lines)
  const now = wordsOf(whole)
  const then = wordsOf(filled(before, width, lines))
  const count = Math.min(now.length, to.step.length - from)
  const late: number[] = []
  const darkStep: number[] = []
  to.base.set(whole.subarray(0, count * 4), from * 4)
  for (let i = 0, y = 0; i < count; y += 1) {
    const dy = (from / width + y + 0.5 - view.top) / view.scale - HEART.y
    const foot = 1 - smooth(FOOT_FROM, SCENE_H, dy + HEART.y)
    for (let x = 0, grain = noise(from + y); x < width; x += 1, i += 1) {
      grain = (grain + 0.618034) % 1
      if ((from + i) % 2 === 0) {
        const dx = (x + 1 - view.left) / view.scale - HEART.x
        to.place[(from + i) >> 1] = Math.min(RINGS - 1, (Math.hypot(dx, dy) / RING) | 0) * TURNS + (((Math.atan2(dy, dx) / Math.PI + 1) * (TURNS / 2)) & (TURNS - 1))
      }
      if (now[i] !== 0) to.step[from + i] = stepOf(now[i]!, foot, grain)
      if (now[i] === then[i]) continue
      late.push(from + i)
      darkStep.push(stepOf(then[i]!, foot, grain))
    }
  }
  if (late.length > 0) {
    to.late = Uint32Array.from([...to.late, ...late])
    to.dark = Uint32Array.from([...to.dark, ...late.map(at => then[at - from]!)])
    to.darkStep = Uint32Array.from([...to.darkStep, ...darkStep])
  }
  to.rowsDone += 1
}

export function addTitle(to: Ready, title: Title | undefined): void {
  if (title !== undefined) to.banner = bannerOf(to.view, wholePatch(to.view), title)
}

/** How far the wave has come, in scene pixels from the tree's heart. */
const waveAt = (ms: number): number => FAR * clamp01((ms - WAVE_FROM_MS) / (WAVE_TO_MS - WAVE_FROM_MS)) ** 1.25

/** The steps of light at every place: the tree's glow and the wave by distance, and rays of two kinds that turn against each other. */
function lightAt(ms: number): Uint8Array {
  const life = smooth(0, 700, ms) * (1 - smooth(AWAKEN_MS - 1500, AWAKEN_MS - 200, ms))
  const front = waveAt(ms)
  const isWave = ms > WAVE_FROM_MS && ms < WAVE_TO_MS + 200
  const pulse = 0.88 + 0.12 * Math.sin(ms / 210)
  const rays = Float32Array.from({ length: TURNS }, (_, i) => {
    const a = (i / TURNS) * 2 * Math.PI
    const one = Math.max(0, Math.sin(a * RAYS + ms / 900))
    const other = Math.max(0, Math.sin(a * (RAYS - 6) - ms / 1300 + 1))

    return (one * one * 0.75 + other ** 3 * 0.6) * STEPS
  })
  const out = new Uint8Array(RINGS * TURNS)
  for (let ring = 0; ring < RINGS; ring += 1) {
    const r = ring * RING
    const behind = front - r
    const wave = isWave ? (behind >= 0 ? Math.exp(-behind / WAVE_WIDTH) : Math.exp(behind / (WAVE_WIDTH * 0.45))) * (1 - 0.45 * clamp01(front / FAR)) : 0
    const glow = (0.62 * life * pulse * Math.exp(-((r / 170) ** 2)) + 0.62 * wave) * STEPS
    const reach = life * smooth(20, 130, r) * (1 - smooth(250, 640, r)) * 0.34
    const from = ring * TURNS
    if (reach * STEPS < 0.5) out.fill(Math.min(STEPS, glow + 0.5), from, from + TURNS)
    else for (let i = 0; i < TURNS; i += 1) out[from + i] = Math.min(STEPS, glow + reach * rays[i]! + 0.5)
  }

  return out
}

/** The tree wakes over the whole picture: a new picture `ms` after the show began. */
export function paintAwaken(from: Ready, seed: number, ms: number): Uint8Array {
  const out = from.base.slice()
  if (ms >= AWAKEN_MS) return out
  const words = wordsOf(out)
  const { step, place, late, dark, darkStep, view } = from
  const front = waveAt(ms)
  const light = lightAt(ms)
  for (let k = 0, i = 0, pairs = words.length >> 1; k < pairs; k += 1, i += 2) {
    const steps = light[place[k]!]!
    if (steps === 0) continue
    words[i] = words[i]! + steps * step[i]!
    words[i + 1] = words[i + 1]! + steps * step[i + 1]!
  }
  for (let i = 0; i < late.length && front < FAR; i += 1) {
    const where = place[late[i]! >> 1]!
    if ((where / TURNS) * RING >= front) words[late[i]!] = dark[i]! + light[where]! * darkStep[i]!
  }
  if (ms <= 0) return out
  if (from.banner !== undefined) paintBanner(from.banner, (ms - TITLE_FROM_MS) / (TITLE_TO_MS - TITLE_FROM_MS), out)
  paintShower(view, seed, ms, out)

  return out
}

/** Leaves over the whole picture, each once. */
function paintShower(view: View, seed: number, ms: number, out: Uint8Array): void {
  const pen = penOf(view, wholePatch(view), out)
  const gone = 1 - smooth(AWAKEN_MS - 700, AWAKEN_MS - 50, ms)
  for (let i = 0; i < LEAF_COUNT; i += 1) {
    const n = seed * 3 + i * 5.3
    const t = (ms - LEAVES_FROM_MS - noise(n) * 1900) / (2300 + 900 * noise(n + 0.6))
    if (t <= 0 || t >= 1) continue
    const from = 250 + noise(n + 0.2) * 620
    const x = from + (from - HEART.x) * 0.75 * t + Math.sin(t * 8 + n) * 13
    const y = 40 + noise(n + 0.8) * 90 + t * (230 + 110 * noise(n + 0.3))
    paintLeaf(pen, x, y, t * 12 + n, 3.4 + 2 * noise(n + 0.5), smooth(0, 0.1, t) * (1 - smooth(0.82, 1, t)) * gone, false)
  }
}
