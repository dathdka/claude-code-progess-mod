import type { SessionRow } from '../types'
import { addLight, around, patchOver, toCells } from './canvas'
import type { Patch, Rgb, View } from './canvas'
import { FIRE_CUTS, WINDOW_CUTS } from './cuts'
import type { Cut } from './cuts'
import { layCut } from './sprites'
import type { Laying, Sprites } from './sprites'

/** What a session's tower shows: a beacon while the session waits for the user, lit windows while it works, nothing while it rests. Fire means nothing else, so a look at the castle tells whether somebody waits. */
export type Light = 'beacon' | 'windows' | 'dark'
export type Tower = { sessionId: string; seat: number; light: Light }
/** A part of the picture that answers the pointer, in cells of its box. */
export type Zone = { id: string; x0: number; y0: number; x1: number; y1: number }

/** The towers, the ones whose fire stands out most first: where the fire burns, and how far it and the windows reach. */
export const SEATS: ReadonlyArray<{ x: number; y: number; fire: Cut; windows: Cut }> = FIRE_CUTS.flatMap((fire, i) => {
  const windows = WINDOW_CUTS[i]

  return windows === undefined ? [] : [{ x: fire.x + fire.width / 2, y: fire.y, fire, windows }]
})
/** The two towers with a pointed roof: their fire burns inside, behind the openings, and only its light moves. */
export const INDOORS: ReadonlySet<number> = new Set([4, 5])
/** The frames of one flicker, after which it repeats. */
export const FLICKER_FRAMES = 12
const FIRE_GLOW = 46
const WINDOW_GLOW = 20
const GLOW: Rgb = [255, 140, 44]
/** The part of a fire's picture that is its iron basket, which stands still. */
const BASKET = 0.3
/** How far a flame leans, in scene pixels, and how much taller than painted it grows. */
const LEAN = 3.2
const STRETCH = 0.16
const HEADROOM = 8
/** Half the width of a tower for the pointer, and how far down its walls reach, in scene pixels. */
const TOWER_REACH = 28
const TOWER_FOOT = 292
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
  const { x, y, width, height } = light === 'beacon' ? spot.fire : spot.windows
  const glow = light === 'beacon' ? FIRE_GLOW - height / 2 : WINDOW_GLOW

  return patchOver(view, x - glow, y - glow, x + width + glow, y + height + glow)
}

/** One flicker as an angle; each tower has its own time. */
const turnOf = (frame: number, seat: number): number => ((frame % FLICKER_FRAMES) / FLICKER_FRAMES) * 2 * Math.PI + seat * 1.7

/** Warm light on all around a picture, strongest at its middle. */
function paintGlow(view: View, patch: Patch, { x, y, width, height }: Cut, reach: number, amount: number, out: Uint8Array): void {
  around(view, patch, x + width / 2, y + height / 2, reach, out, (offset, dx, dy) => {
    const near = Math.max(0, 1 - Math.hypot(dx, dy) / reach)
    addLight(out, offset, GLOW, near * near * amount)
  })
}

/** The painted flame, leaning and growing above its basket. */
function flameBend({ height }: Cut, turn: number): NonNullable<Laying['bend']> {
  const grown = 1 + STRETCH * Math.sin(turn)

  return (x, y) => {
    const up = 1 - y / height - BASKET
    if (up <= 0) return [x, y]

    return [x - Math.sin(turn * 2 + up * 4) * LEAN * up, (1 - BASKET - up / grown) * height]
  }
}

/** Paints one frame of a tower's light over a patch of the painting. */
export function paintLight(view: View, patch: Patch, { seat, light }: Tower, frame: number, sprites: Sprites, out: Uint8Array): void {
  const spot = SEATS[seat]
  if (spot === undefined || light === 'dark') return
  const turn = turnOf(frame, seat)
  if (light === 'beacon') {
    paintGlow(view, patch, spot.fire, FIRE_GLOW, 0.62 + 0.16 * Math.sin(turn), out)
    const laying = INDOORS.has(seat) ? { amount: 0.86 + 0.14 * Math.sin(turn * 2 + 1) } : { bend: flameBend(spot.fire, turn), headroom: HEADROOM }

    return layCut(view, patch, spot.fire, sprites.fires[seat], out, laying)
  }
  // candle light: two waves that never quite meet
  const flicker = 0.76 + 0.16 * Math.sin(turn) + 0.08 * Math.sin(turn * 3 + 1)
  paintGlow(view, patch, spot.windows, WINDOW_GLOW, 0.4 * flicker, out)
  layCut(view, patch, spot.windows, sprites.windows[seat], out, { amount: flicker })
}

/** Where the pointer finds each tower, a dark one too. */
export function towerZones(view: View, towers: readonly Tower[]): Zone[] {
  return towers.flatMap(({ sessionId, seat }) => {
    const spot = SEATS[seat]
    if (spot === undefined) return []
    const from = toCells(view, spot.x - TOWER_REACH, spot.y)
    const to = toCells(view, spot.x + TOWER_REACH, TOWER_FOOT)

    return [{ id: towerId(sessionId), x0: from.column, y0: from.row, x1: to.column, y1: to.row }]
  })
}
