/** The painting's pixels and how they lie under the terminal's cells, so that light, houses and sparks can be painted over parts of it. */

/** The frames of tools/gen-citadel.py, in pixels. */
export const SCENE_W = 1040
export const SCENE_H = 416
const PALETTE_BYTES = 768
const RUN_BYTES = 5

/** The pixels a newly lit window group changes: `at[i]` onwards, `length[i]` of them, taken from `pixels` in turn. */
type LitStep = { at: number[]; length: number[]; pixels: Uint8Array }
export type Scene = { palette: Uint8Array; dark: Uint8Array; steps: LitStep[] }
/** Where the painting lies in its box: pixels of a cell, pixels per scene pixel, and the margins the kept aspect leaves. */
export type View = { columns: number; rows: number; cellW: number; cellH: number; scale: number; left: number; top: number }
/** A rectangle of whole cells inside the painting's box. */
export type Patch = { column: number; row: number; columns: number; rows: number }
export type Rgb = readonly [number, number, number]

/** Reads scene.bin; undefined when it is not what the generator writes. */
export function parseScene(bytes: Uint8Array): Scene | undefined {
  const start = PALETTE_BYTES + SCENE_W * SCENE_H
  if (bytes.length < start) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const steps: LitStep[] = []
  let at = start
  while (at < bytes.length) {
    if (at + 4 > bytes.length) return undefined
    const count = view.getUint32(at, true)
    const head = at + 4
    if (head + count * RUN_BYTES > bytes.length) return undefined
    const runs = Array.from({ length: count }, (_, i) => head + i * RUN_BYTES)
    const length = runs.map(r => bytes[r + 4] ?? 0)
    const from = head + count * RUN_BYTES
    at = from + length.reduce((sum, n) => sum + n, 0)
    if (at > bytes.length) return undefined
    steps.push({ at: runs.map(r => view.getUint32(r, true)), length, pixels: bytes.subarray(from, at) })
  }

  return { palette: bytes.subarray(0, PALETTE_BYTES), dark: bytes.subarray(PALETTE_BYTES, start), steps }
}

/** The palette indexes with the first `lit` window groups lit. */
export function litPixels(scene: Scene, lit: number): Uint8Array {
  const out = scene.dark.slice()
  for (const step of scene.steps.slice(0, lit)) {
    let from = 0
    step.at.forEach((at, i) => {
      const n = step.length[i] ?? 0
      out.set(step.pixels.subarray(from, from + n), at)
      from += n
    })
  }

  return out
}

/** The painting in `columns` x `rows` cells: the terminal keeps its aspect and centres it. Finer cells than the painting are halved, so no more is painted than can be seen. */
export function viewOf(columns: number, rows: number, cell: { width: number; height: number }): View {
  const isFine = columns * cell.width > SCENE_W && cell.width % 2 === 0 && cell.height % 2 === 0
  const cellW = isFine ? cell.width / 2 : cell.width
  const cellH = isFine ? cell.height / 2 : cell.height
  const scale = Math.min((columns * cellW) / SCENE_W, (rows * cellH) / SCENE_H)

  return { columns, rows, cellW, cellH, scale, left: (columns * cellW - SCENE_W * scale) / 2, top: (rows * cellH - SCENE_H * scale) / 2 }
}

/** A scene point in cells of the box, with the fraction. */
export function toCells(view: View, x: number, y: number): { column: number; row: number } {
  return { column: (view.left + x * view.scale) / view.cellW, row: (view.top + y * view.scale) / view.cellH }
}

/** A point of the box, in cells, as a scene point. */
export function toScene(view: View, column: number, row: number): { x: number; y: number } {
  return { x: (column * view.cellW - view.left) / view.scale, y: (row * view.cellH - view.top) / view.scale }
}

/** The whole cells that cover a scene rectangle, cut to the box; undefined when none do. */
export function patchOver(view: View, x0: number, y0: number, x1: number, y1: number): Patch | undefined {
  const from = toCells(view, x0, y0)
  const to = toCells(view, x1, y1)
  const column = Math.max(0, Math.floor(from.column))
  const row = Math.max(0, Math.floor(from.row))
  const columns = Math.min(view.columns, Math.ceil(to.column)) - column
  const rows = Math.min(view.rows, Math.ceil(to.row)) - row

  return columns > 0 && rows > 0 ? { column, row, columns, rows } : undefined
}

export const patchSize = (view: View, patch: Patch): { width: number; height: number } => ({ width: patch.columns * view.cellW, height: patch.rows * view.cellH })

/** Per pixel of one axis: the two scene pixels it lies between and the share of the second; -1 outside the painting. */
function axis(count: number, first: number, margin: number, scale: number, limit: number) {
  const at = new Int32Array(count)
  const share = new Float32Array(count)
  for (let i = 0; i < count; i += 1) {
    const u = (first + i + 0.5 - margin) / scale
    const s = Math.min(limit - 1.001, Math.max(0, u - 0.5))
    at[i] = u < 0 || u > limit ? -1 : Math.floor(s)
    share[i] = s - Math.floor(s)
  }

  return { at, share }
}

/** The painting under a patch as RGBA, scaled the way the terminal scales it; clear outside the painting. */
export function paintPatch(scene: Scene, pixels: Uint8Array, view: View, patch: Patch): Uint8Array {
  const { width, height } = patchSize(view, patch)
  const out = new Uint8Array(width * height * 4)
  const xs = axis(width, patch.column * view.cellW, view.left, view.scale, SCENE_W)
  const ys = axis(height, patch.row * view.cellH, view.top, view.scale, SCENE_H)
  const { palette } = scene
  for (let y = 0, o = 0; y < height; y += 1) {
    const line = ys.at[y]! * SCENE_W
    const fy = ys.share[y]!
    for (let x = 0; x < width; x += 1, o += 4) {
      const column = xs.at[x]!
      if (line < 0 || column < 0) continue
      const fx = xs.share[x]!
      const p = line + column
      const a = pixels[p]! * 3
      const b = pixels[p + 1]! * 3
      const c = pixels[p + SCENE_W]! * 3
      const d = pixels[p + SCENE_W + 1]! * 3
      const wa = (1 - fx) * (1 - fy)
      const wb = fx * (1 - fy)
      const wc = (1 - fx) * fy
      const wd = fx * fy
      out[o] = palette[a]! * wa + palette[b]! * wb + palette[c]! * wc + palette[d]! * wd + 0.5
      out[o + 1] = palette[a + 1]! * wa + palette[b + 1]! * wb + palette[c + 1]! * wc + palette[d + 1]! * wd + 0.5
      out[o + 2] = palette[a + 2]! * wa + palette[b + 2]! * wb + palette[c + 2]! * wc + palette[d + 2]! * wd + 0.5
      out[o + 3] = 255
    }
  }

  return out
}

/** Calls `paint` for each painted pixel of `out` within `reach` scene pixels of (x, y), with its offset in bytes and its distance from the point in scene pixels. */
export function around(view: View, patch: Patch, x: number, y: number, reach: number, out: Uint8Array, paint: (offset: number, dx: number, dy: number) => void): void {
  const { width, height } = patchSize(view, patch)
  const ox = view.left - patch.column * view.cellW
  const oy = view.top - patch.row * view.cellH
  const x0 = Math.max(0, Math.floor(ox + (x - reach) * view.scale))
  const x1 = Math.min(width - 1, Math.ceil(ox + (x + reach) * view.scale))
  const y0 = Math.max(0, Math.floor(oy + (y - reach) * view.scale))
  const y1 = Math.min(height - 1, Math.ceil(oy + (y + reach) * view.scale))
  for (let py = y0; py <= y1; py += 1) {
    for (let px = x0; px <= x1; px += 1) {
      const offset = (py * width + px) * 4
      if (out[offset + 3] !== 0) paint(offset, (px + 0.5 - ox) / view.scale - x, (py + 0.5 - oy) / view.scale - y)
    }
  }
}

/** Adds light: `amount` 0 to 1 of `color` screened over the pixel. */
export function addLight(out: Uint8Array, offset: number, color: Rgb, amount: number): void {
  for (let c = 0; c < 3; c += 1) out[offset + c] = 255 - ((255 - out[offset + c]!) * (255 - color[c]! * Math.min(1, amount))) / 255
}

/** Covers the pixel with `amount` 0 to 1 of `color`. */
export function cover(out: Uint8Array, offset: number, color: Rgb, amount: number): void {
  const share = Math.min(1, amount)
  for (let c = 0; c < 3; c += 1) out[offset + c] = out[offset + c]! * (1 - share) + color[c]! * share
}

/** Base64 as the terminal's pictures take it; the engine's environment has it, the language's typings do not yet. */
export const encode = (bytes: Uint8Array): string => (bytes as Uint8Array & { toBase64: () => string }).toBase64()
export const decode = (text: string): Uint8Array => (Uint8Array as unknown as { fromBase64: (t: string) => Uint8Array }).fromBase64(text)
