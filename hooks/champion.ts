import { SCENE_W, noise, patchOver, patchSize, toCells } from './canvas'
import type { Patch, Rgb, View } from './canvas'
import { FIGURES, FIGURE_MARGIN, GRID_STEP, IDLE_FRAMES, IDLE_UNIT, STRIKE_FRAMES, STRIKE_UNIT } from './figures'
import type { FigureName } from './figures'
import type { Zone } from './towers'

/** A figure as its file has it: the picture, and per frame how far each point of a grid has moved. `size` = the picture's own, when it is finer than the scene. */
export type Figure = { name: FigureName; size?: { width: number; height: number }; rgba: Uint8Array; idle: Int8Array[]; strike: Int8Array[] }
/** One who stands in the painting. `strikeAt` = when its last blow, or the last blow on it, began; `comesAt` and `fallsAt` = when it forms out of embers and when it falls into them; 0 for none. `glow` colours what its blade leaves in the air; the one that is hit has none. */
export type Champion = { figure: Figure; seat: 'left' | 'right'; strikeAt: number; comesAt: number; fallsAt: number; glow: Rgb | null }
/** What a figure does and the frame of it; nothing is left of it once it has fallen. */
export type Pose = { kind: 'idle' | 'strike' | 'fade' | 'gone'; frame: number }
/** One frame of a figure at the size of a view, colours already multiplied by alpha; light has colour without alpha. */
type Picture = { width: number; height: number; rgba: Uint8Array }
/** `left` = the pixels before the figure's own picture. `runs` = its solid parts, as row, column and length; `edges` = the other pixels that show, as row and column. */
type Layer = Picture & { left: number; runs: Int32Array; edges: Int32Array }

/** Where they stand, in scene pixels: the knight's middle, the dragon's left, and the ground under both. */
const KNIGHT_X = 112
const DRAGON_X = 758
const GROUND_Y = 400
/** A breath is slower than the lights: one frame of it in this many milliseconds. */
export const BREATH_FRAME_MS = 200
export const STRIKE_FRAME_MS = 100
export const BLOW_MS = STRIKE_FRAMES * STRIKE_FRAME_MS
/** Embers take a figure in this many frames; it comes out of them faster than it falls into them. */
export const FADE_FRAMES = 8
export const COMES_FRAME_MS = 150
const FALLS_FRAME_MS = 250
export const COMES_MS = FADE_FRAMES * COMES_FRAME_MS
/** The last blow, then the embers. */
export const FALLS_MS = BLOW_MS + FADE_FRAMES * FALLS_FRAME_MS
/** How far a blow carries a figure out of its picture, to the left and to the right. */
export const SWING = { left: 44, right: 92 }
const RGBA = 4
/** The part of a figure's picture the pointer finds. */
const BODY = { x0: 0.22, x1: 0.78, y0: 0.12 }
/** As good as solid: rounding took the rest. */
const SOLID = 250
const POINT = 2
/** The blow lands in this frame of the strike; what the blade leaves in the air fades from here. */
const LANDS = 3
const TRAIL_FROM = 2
const TRAIL_TO = 7
/** The light the blade leaves: from high behind the shoulder to low in front, as angles, and how wide it is for its radius. */
const ARC = { from: -1.95, to: 0.75, reach: 0.56, width: 0.2 }
/** How white the one that is hit flashes, per frame from the one the blow lands in. */
const FLASH = [0.55, 0.3, 0.12]
/** Embers eat a figure in squares of this many pixels, from its head down, and glow at the edge of what is left. */
const EMBER_CELL = 2
const EMBER: Rgb = [255, 120, 44]
const EMBER_EDGE = 0.14

/** The figures brought to the size of a view, and their frames: they outlive everything else that is kept, as only the view and the figure change them. */
let fits = new Map<string, Picture>()
let layers = new Map<string, Layer>()
/** Two figures have 30 frames each. */
const MAX_LAYERS = 90

export function resetChampions(): void {
  fits = new Map()
  layers = new Map()
}

export const isFigure = (name: string): name is FigureName => Object.hasOwn(FIGURES, name)

/** Reads a file of assets/knights; undefined when its length is not that of the figure. */
export function parseFigure(name: FigureName, bytes: Uint8Array): Figure | undefined {
  const { width, height, columns, rows } = FIGURES[name]
  const picture = width * height * RGBA
  const grid = columns * rows * POINT
  if (bytes.length !== picture + grid * (IDLE_FRAMES + STRIKE_FRAMES)) return undefined
  const frame = (i: number): Int8Array => new Int8Array(bytes.buffer, bytes.byteOffset + picture + i * grid, grid)

  return {
    name,
    rgba: bytes.subarray(0, picture),
    idle: Array.from({ length: IDLE_FRAMES }, (_, i) => frame(i)),
    strike: Array.from({ length: STRIKE_FRAMES }, (_, i) => frame(IDLE_FRAMES + i)),
  }
}

/** Where the picture of a figure lies in the scene, with its clear edge. */
export function placeAt(name: FigureName, seat: Champion['seat']): { x: number; y: number; width: number; height: number } {
  const { width, height } = FIGURES[name]

  return { x: seat === 'left' ? Math.max(-FIGURE_MARGIN, KNIGHT_X - width / 2) : DRAGON_X, y: GROUND_Y + FIGURE_MARGIN - height, width, height }
}

export const placeOf = ({ figure, seat }: Champion): ReturnType<typeof placeAt> => placeAt(figure.name, seat)

/** What a figure does at `now`. */
export function poseAt({ strikeAt, comesAt, fallsAt }: Champion, now: number, isMoving: boolean): Pose {
  if (!isMoving) return { kind: fallsAt === 0 ? 'idle' : 'gone', frame: 0 }
  if (fallsAt !== 0 && now >= fallsAt + BLOW_MS) {
    const frame = Math.floor((now - fallsAt - BLOW_MS) / FALLS_FRAME_MS)

    return { kind: frame < FADE_FRAMES ? 'fade' : 'gone', frame: Math.min(frame, FADE_FRAMES - 1) }
  }
  const hitAt = fallsAt === 0 ? strikeAt : fallsAt
  if (hitAt !== 0 && now >= hitAt && now - hitAt < BLOW_MS) return { kind: 'strike', frame: Math.floor((now - hitAt) / STRIKE_FRAME_MS) }
  if (comesAt !== 0 && now - comesAt < COMES_MS) return { kind: 'fade', frame: FADE_FRAMES - 1 - Math.max(0, Math.floor((now - comesAt) / COMES_FRAME_MS)) }

  return { kind: 'idle', frame: Math.floor(now / BREATH_FRAME_MS) % IDLE_FRAMES }
}

/** What makes a tile with this figure in it another picture. */
export function poseName(champion: Champion, now: number, isMoving: boolean): string {
  const { kind, frame } = poseAt(champion, now, isMoving)

  return `${champion.figure.name}/${kind}${frame}`
}

const isReaching = ({ strikeAt, fallsAt }: Champion): boolean => strikeAt !== 0 || fallsAt !== 0

/** The key of a figure's tile. The wider tile of a blow is another one: a picture sent before the pane is drawn again would be squeezed into the old one. */
export const championKey = (champion: Champion): string => `champion-${champion.seat}${isReaching(champion) ? '-blow' : ''}`

/** How far the breath carries a wing beyond the figure at rest. */
const BREATH_REACH = 4

/** The cells a figure can reach: more of them around a blow. */
export function championPatch(view: View, champion: Champion): Patch | undefined {
  const { x, y, width, height } = placeOf(champion)
  const isStrike = isReaching(champion)

  return patchOver(view, x + FIGURE_MARGIN - (isStrike ? SWING.left : BREATH_REACH), y, x + width - FIGURE_MARGIN + (isStrike ? SWING.right : BREATH_REACH), y + height - FIGURE_MARGIN)
}

/** The picture at the size of the view, each pixel the mean of those it covers. */
function fitOf({ name, rgba, size }: Figure, scale: number): Picture {
  const key = `${name}@${scale}`
  const kept = fits.get(key)
  if (kept !== undefined) return kept
  const { width: from, height: tall } = size ?? FIGURES[name]
  const width = Math.max(1, Math.round(FIGURES[name].width * scale))
  const height = Math.max(1, Math.round(FIGURES[name].height * scale))
  const out = new Uint8Array(width * height * RGBA)
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.floor((y * tall) / height)
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * tall) / height))
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor((x * from) / width)
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * from) / width))
      let red = 0
      let green = 0
      let blue = 0
      let alpha = 0
      for (let v = y0; v < y1; v += 1) {
        for (let u = x0; u < x1; u += 1) {
          const at = (v * from + u) * RGBA
          const a = rgba[at + 3]!
          if (a === 0) continue
          red += rgba[at]! * a
          green += rgba[at + 1]! * a
          blue += rgba[at + 2]! * a
          alpha += a
        }
      }
      if (alpha === 0) continue
      const count = (y1 - y0) * (x1 - x0)
      const at = (y * width + x) * RGBA
      out[at] = red / (255 * count)
      out[at + 1] = green / (255 * count)
      out[at + 2] = blue / (255 * count)
      out[at + 3] = alpha / count
    }
  }
  const fit = { width, height, rgba: out }
  fits.set(key, fit)

  return fit
}

/** One row of the movement between two rows of the grid, in pixels of the view: x and y of each column. */
function rowOf(grid: Int8Array, columns: number, rows: number, at: number, zoom: number, out: Float32Array): void {
  const row = Math.min(rows - 1.001, Math.max(0, at))
  const first = Math.floor(row) * columns * POINT
  const share = row - Math.floor(row)
  for (let i = 0; i < columns * POINT; i += 1) out[i] = (grid[first + i]! * (1 - share) + grid[first + columns * POINT + i]! * share) * zoom
}

/** A frame of a figure: every pixel is taken from where the movement brought it. `left` clear pixels stand before the picture. */
function bend(fit: Picture, grid: Int8Array, size: { columns: number; rows: number }, scale: number, unit: number, layer: Picture, left: number): void {
  const { width: from, height: tall, rgba: source } = fit
  const { width, height, rgba: out } = layer
  const line = new Float32Array(size.columns * POINT)
  const perCell = 1 / (GRID_STEP * scale)
  for (let y = 0; y < height; y += 1) {
    rowOf(grid, size.columns, size.rows, (y + 0.5) * perCell, scale / unit, line)
    for (let x = 0; x < width; x += 1) {
      const cell = Math.min(size.columns - 1.001, Math.max(0, (x - left + 0.5) * perCell))
      const c = cell | 0
      const share = cell - c
      const u = x - left - (line[c * 2]! * (1 - share) + line[c * 2 + 2]! * share)
      const v = y - (line[c * 2 + 1]! * (1 - share) + line[c * 2 + 3]! * share)
      if (u < 0 || v < 0 || u >= from - 1 || v >= tall - 1) continue
      const x0 = u | 0
      const y0 = v | 0
      const p = (y0 * from + x0) * RGBA
      const q = p + from * RGBA
      if (source[p + 3] === 0 && source[p + 7] === 0 && source[q + 3] === 0 && source[q + 7] === 0) continue
      const fx = u - x0
      const fy = v - y0
      const a = (1 - fx) * (1 - fy)
      const b = fx * (1 - fy)
      const d = (1 - fx) * fy
      const e = fx * fy
      const at = (y * width + x) * RGBA
      out[at] = source[p]! * a + source[p + 4]! * b + source[q]! * d + source[q + 4]! * e
      out[at + 1] = source[p + 1]! * a + source[p + 5]! * b + source[q + 1]! * d + source[q + 5]! * e
      out[at + 2] = source[p + 2]! * a + source[p + 6]! * b + source[q + 2]! * d + source[q + 6]! * e
      out[at + 3] = source[p + 3]! * a + source[p + 7]! * b + source[q + 3]! * d + source[q + 7]! * e
    }
  }
}

/** The light a blade leaves: a crescent that the blow draws and that fades from its tail. */
function addTrail({ width, height, rgba }: Picture, middle: number, frame: number, [red, green, blue]: Rgb): void {
  const drawn = Math.min(1, (frame - TRAIL_FROM + 1) / (LANDS - TRAIL_FROM + 1))
  const fades = Math.max(0, (frame - LANDS) / (TRAIL_TO - LANDS))
  const lead = ARC.from + (ARC.to - ARC.from) * drawn
  const reach = height * ARC.reach
  const cy = height * 0.5
  for (let y = 0; y < height; y += 1) {
    for (let x = Math.max(0, middle | 0); x < width; x += 1) {
      const dx = x - middle
      const dy = y - cy
      const r = Math.hypot(dx, dy) / reach
      if (r > 1.02 || r < 1 - ARC.width * 1.6) continue
      const angle = Math.atan2(dy, dx)
      const along = (angle - ARC.from) / (lead - ARC.from)
      if (along < 0 || along > 1) continue
      // widest in the middle of the sweep, sharp outside and soft inside
      const wide = ARC.width * Math.sin(Math.PI * Math.min(1, along * 0.85 + 0.1))
      const inward = (1 - r) / wide
      if (inward < -0.1 || inward > 1) continue
      const light = Math.max(0, along - fades) * (1 - Math.max(0, inward)) ** 1.5 * (1 - fades)
      const at = (y * width + x) * RGBA
      const white = light * light
      rgba[at] = Math.min(255, rgba[at]! + (red + (255 - red) * white) * light)
      rgba[at + 1] = Math.min(255, rgba[at + 1]! + (green + (255 - green) * white) * light)
      rgba[at + 2] = Math.min(255, rgba[at + 2]! + (blue + (255 - blue) * white) * light)
    }
  }
}

/** Whitens a picture whose colours are multiplied by alpha. */
function whiten({ rgba }: Picture, share: number): void {
  for (let at = 0; at < rgba.length; at += RGBA) {
    const alpha = rgba[at + 3]!
    if (alpha === 0) continue
    for (let c = at; c < at + 3; c += 1) rgba[c] = rgba[c]! + (alpha - rgba[c]!) * share
  }
}

/** Takes away what the embers have eaten by a frame of the fade. */
function burn({ width, height, rgba }: Picture, frame: number): void {
  const eaten = (frame + 1) / (FADE_FRAMES + 1)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * RGBA
      const alpha = rgba[at + 3]!
      if (alpha === 0) continue
      const cell = noise(((x / EMBER_CELL) | 0) * 1.31 + ((y / EMBER_CELL) | 0) * 71.7)
      const left = 0.55 * cell + 0.45 * (y / height) - eaten * (1 + EMBER_EDGE) + EMBER_EDGE
      if (left <= 0) rgba.fill(0, at, at + RGBA)
      else if (left < EMBER_EDGE) for (let c = 0; c < 3; c += 1) rgba[at + c] = (EMBER[c]! * alpha) / 255
    }
  }
}

/** Finds what can be copied row by row and what has to be mixed: a figure is mostly solid, and mixing is slow. */
function sorted(picture: Picture, left: number): Layer {
  const { width, height, rgba } = picture
  const runs: number[] = []
  const edges: number[] = []
  for (let y = 0; y < height; y += 1) {
    let from = -1
    for (let x = 0; x <= width; x += 1) {
      const at = (y * width + x) * RGBA
      const alpha = x < width ? rgba[at + 3]! : 0
      if (alpha >= SOLID) {
        rgba[at + 3] = 255
        if (from < 0) from = x
        continue
      }
      if (from >= 0) runs.push(y, from, x - from)
      from = -1
      if (x < width && (alpha > 0 || rgba[at]! > 0)) edges.push(y, x)
    }
  }

  return { ...picture, left, runs: Int32Array.from(runs), edges: Int32Array.from(edges) }
}

/** A frame at the size of the view; made once. */
function layerOf({ scale }: View, { figure, glow }: Champion, { kind, frame }: Pose): Layer {
  const key = `${figure.name}@${scale}/${kind}${frame}`
  const kept = layers.get(key)
  if (kept !== undefined) return kept
  // a pane of another size makes all of them anew
  if (layers.size >= MAX_LAYERS) resetChampions()
  const isStrike = kind === 'strike'
  const fit = fitOf(figure, scale)
  const left = isStrike ? Math.round(SWING.left * scale) : 0
  const width = fit.width + left + (isStrike ? Math.round(SWING.right * scale) : 0)
  const picture: Picture = { width, height: fit.height, rgba: new Uint8Array(width * fit.height * RGBA) }
  const grid = isStrike ? figure.strike[frame] : figure.idle[kind === 'idle' ? frame : 0]
  if (grid !== undefined) bend(fit, grid, FIGURES[figure.name], scale, isStrike ? STRIKE_UNIT : IDLE_UNIT, picture, left)
  if (kind === 'fade') burn(picture, frame)
  if (isStrike && glow !== null && frame >= TRAIL_FROM && frame < TRAIL_TO) addTrail(picture, left + fit.width * 0.55, frame, glow)
  const flash = isStrike && glow === null ? (FLASH[frame - LANDS] ?? 0) : 0
  if (flash > 0) whiten(picture, flash)
  const layer = sorted(picture, left)
  layers.set(key, layer)

  return layer
}

/** Lays a figure as it stands at `now` over a patch of the painting. */
export function paintChampion(view: View, patch: Patch, champion: Champion, now: number, isMoving: boolean, out: Uint8Array): void {
  const pose = poseAt(champion, now, isMoving)
  if (pose.kind === 'gone') return
  const place = placeOf(champion)
  const size = patchSize(view, patch)
  const { width, height, left, rgba, runs, edges } = layerOf(view, champion, pose)
  // from pixels of the layer to those of the patch
  const dx = Math.round(view.left + place.x * view.scale - patch.column * view.cellW) - left
  const dy = Math.round(view.top + place.y * view.scale - patch.row * view.cellH)
  // a blow may carry a figure over the painting's edge
  const first = Math.max(0, -dx, Math.ceil(view.left - patch.column * view.cellW) - dx)
  const last = Math.min(width, size.width - dx, Math.floor(view.left + SCENE_W * view.scale - patch.column * view.cellW) - dx)
  const top = Math.max(0, -dy)
  const bottom = Math.min(height, size.height - dy)
  for (let i = 0; i < runs.length; i += 3) {
    const y = runs[i]!
    const x0 = Math.max(first, runs[i + 1]!)
    const x1 = Math.min(last, runs[i + 1]! + runs[i + 2]!)
    if (y < top || y >= bottom || x0 >= x1) continue
    out.set(rgba.subarray((y * width + x0) * RGBA, (y * width + x1) * RGBA), ((y + dy) * size.width + x0 + dx) * RGBA)
  }
  for (let i = 0; i < edges.length; i += 2) {
    const y = edges[i]!
    const x = edges[i + 1]!
    if (y < top || y >= bottom || x < first || x >= last) continue
    const from = (y * width + x) * RGBA
    const at = ((y + dy) * size.width + x + dx) * RGBA
    const rest = 1 - rgba[from + 3]! / 255
    out[at] = Math.min(255, rgba[from]! + out[at]! * rest)
    out[at + 1] = Math.min(255, rgba[from + 1]! + out[at + 1]! * rest)
    out[at + 2] = Math.min(255, rgba[from + 2]! + out[at + 2]! * rest)
  }
}

/** Where the pointer finds a figure: its body, not the tips of its wings. */
export function championZone(view: View, champion: Champion, id: string): Zone {
  const { x, y, width, height } = placeOf(champion)
  const from = toCells(view, x + width * BODY.x0, y + height * BODY.y0)
  const to = toCells(view, x + width * BODY.x1, y + height)

  return { id, x0: from.column, y0: from.row, x1: to.column, y1: to.row }
}
