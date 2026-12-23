import type { SessionRow } from '../types'
import { addLight, around, cover, patchOver, toCells } from './canvas'
import type { Patch, Rgb, View } from './canvas'

/** What a session's tower shows: a beacon while the session waits for the user, lit windows while it works, nothing while it rests. Fire means nothing else, so a look at the castle tells whether somebody waits. */
export type Light = 'beacon' | 'windows' | 'dark'
export type Tower = { sessionId: string; seat: number; light: Light }
/** A part of the picture that answers the pointer, in cells of its box. */
export type Zone = { id: string; x0: number; y0: number; x1: number; y1: number }

type Point = readonly [number, number]
/** The tops of the towers, in scene pixels, the ones that stand out most first, and where their windows are from there. */
export const SEATS: ReadonlyArray<{ x: number; y: number; windows: readonly Point[] }> = [
  { x: 643, y: 166, windows: [[-7, 49], [7, 49]] },
  { x: 386, y: 130, windows: [[-6, 57], [5, 57]] },
  { x: 293, y: 262, windows: [[-5, 15]] },
  { x: 713, y: 235, windows: [[-5, 14], [5, 14]] },
  { x: 341, y: 196, windows: [[-4, 35]] },
  { x: 525, y: 261, windows: [[2, 20], [2, 42]] },
  { x: 750, y: 272, windows: [[3, 16]] },
  { x: 588, y: 261, windows: [[3, 20], [3, 42]] },
]
/** The frames of one flicker, after which it repeats. */
export const FLICKER_FRAMES = 12
const BEACON = { height: 56, width: 24, glow: 62 }
const GLOW: Rgb = [255, 132, 36]
const FLAME: ReadonlyArray<{ size: number; color: Rgb }> = [
  { size: 1, color: [236, 74, 22] },
  { size: 0.72, color: [255, 158, 40] },
  { size: 0.42, color: [255, 240, 176] },
]
/** How much of a flame's width its soft edge takes. */
const EDGE = 0.22
const WINDOW = { width: 6, height: 13, glow: 30 }
const PANE_LIGHT: Rgb = [255, 226, 140]
const WINDOW_GLOW: Rgb = [255, 170, 70]
/** Half the width of a tower for the pointer, and how far down its walls reach, in scene pixels. */
const TOWER_REACH = 30
const TOWER_FOOT = 312
const RANK: Readonly<Record<SessionRow['state'], number>> = { waiting: 0, busy: 1, other: 2 }
const LIGHT_OF: Readonly<Record<SessionRow['state'], Light>> = { waiting: 'beacon', busy: 'windows', other: 'dark' }

export const towerId = (sessionId: string): string => `tower:${sessionId}`

/** A tower per session: one keeps its tower as long as it lives, and with more sessions than towers those that wait, then those that work, get one. */
export function seatSessions(rows: readonly SessionRow[], last: readonly Tower[]): Tower[] {
  const ranked = [...rows].sort((a, b) => RANK[a.state] - RANK[b.state] || a.startedAt - b.startedAt).slice(0, SEATS.length)
  const kept = new Map(last.filter(t => ranked.some(r => r.sessionId === t.sessionId)).map(t => [t.sessionId, t.seat]))
  const free = SEATS.map((_, i) => i).filter(i => ![...kept.values()].includes(i))

  return ranked.map(r => ({ sessionId: r.sessionId, seat: kept.get(r.sessionId) ?? free.shift() ?? 0, light: LIGHT_OF[r.state] }))
}

/** The cells a tower's light reaches; undefined for a dark tower. */
export function lightPatch(view: View, { seat, light }: Tower): Patch | undefined {
  const spot = SEATS[seat]
  if (spot === undefined || light === 'dark') return undefined
  const { x, y, windows } = spot
  if (light === 'beacon') return patchOver(view, x - BEACON.glow * 0.7, y - BEACON.height * 1.25, x + BEACON.glow * 0.7, y + BEACON.glow * 0.4)
  const rows = windows.map(w => w[1])

  return patchOver(view, x - WINDOW.glow, y + Math.min(...rows) - WINDOW.glow, x + WINDOW.glow, y + Math.max(...rows) + WINDOW.glow)
}

/** One flicker as an angle; each tower has its own time. */
const turnOf = (frame: number, seat: number): number => ((frame % FLICKER_FRAMES) / FLICKER_FRAMES) * 2 * Math.PI + seat * 1.7

function paintBeacon(view: View, patch: Patch, x: number, y: number, turn: number, out: Uint8Array): void {
  const { height, width, glow } = BEACON
  const pulse = 1 + 0.16 * Math.sin(turn)
  around(view, patch, x, y - height * 0.35, glow, out, (offset, dx, dy) => {
    const near = Math.max(0, 1 - Math.hypot(dx, dy) / glow)
    addLight(out, offset, GLOW, near * near * 0.85 * pulse)
  })
  around(view, patch, x, y - height / 2, height, out, (offset, dx, dy) => {
    const up = (height / 2 - dy) / (height * pulse)
    if (up < 0 || up > 1) return
    const lean = Math.sin(turn * 2 + up * 5) * width * 0.22 * up
    for (const { size, color } of FLAME) {
      const h = up / size
      if (h > 1) continue
      // a drop: narrow at the foot, widest at a third, a point at the top
      const half = (width / 2) * size * Math.sin(Math.PI * 0.85 * (1 - h) ** 1.5)
      const inside = Math.min(1, Math.max(0, (half - Math.abs(dx - lean)) / (width * EDGE) + 0.5))
      cover(out, offset, color, inside * (1 - 0.55 * h))
    }
  })
}

function paintWindow(view: View, patch: Patch, x: number, y: number, turn: number, out: Uint8Array): void {
  // candle light: two waves that never quite meet
  const flicker = 0.72 + 0.18 * Math.sin(turn) + 0.1 * Math.sin(turn * 3 + 1)
  around(view, patch, x, y, WINDOW.glow, out, (offset, dx, dy) => {
    const near = Math.max(0, 1 - Math.hypot(dx, dy) / WINDOW.glow)
    addLight(out, offset, WINDOW_GLOW, near * near * 0.75 * flicker)
    const inside = Math.min(1, Math.max(0, WINDOW.width / 2 - Math.abs(dx) + 0.5)) * Math.min(1, Math.max(0, WINDOW.height / 2 - Math.abs(dy) + 0.5))
    if (inside > 0) cover(out, offset, PANE_LIGHT, inside * flicker)
  })
}

/** Paints one frame of a tower's light over a patch of the painting. */
export function paintLight(view: View, patch: Patch, { seat, light }: Tower, frame: number, out: Uint8Array): void {
  const spot = SEATS[seat]
  if (spot === undefined || light === 'dark') return
  const turn = turnOf(frame, seat)
  if (light === 'beacon') return paintBeacon(view, patch, spot.x, spot.y, turn, out)
  spot.windows.forEach(([dx, dy], i) => paintWindow(view, patch, spot.x + dx, spot.y + dy, turn + i, out))
}

/** Where the pointer finds each tower, a dark one too. */
export function towerZones(view: View, towers: readonly Tower[]): Zone[] {
  return towers.flatMap(({ sessionId, seat, light }) => {
    const spot = SEATS[seat]
    if (spot === undefined) return []
    const from = toCells(view, spot.x - TOWER_REACH, spot.y - (light === 'beacon' ? BEACON.height : 0))
    const to = toCells(view, spot.x + TOWER_REACH, TOWER_FOOT)

    return [{ id: towerId(sessionId), x0: from.column, y0: from.row, x1: to.column, y1: to.row }]
  })
}
