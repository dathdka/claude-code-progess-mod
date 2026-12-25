import type { Foe, Item, Plan } from '../types'
import { clamp01, cover, patchOver, patchSize, smooth } from './canvas'
import type { Patch, Rgb, View } from './canvas'
import { currentPhase, phaseDoneCount } from './plan'

/** A phase of the work: the tasks of one parent, or one phase of the plan. */
export type Group = { key: string; name: string; done: number; total: number; isCurrent: boolean }

/** A beaten foe stands at zero this long before the next one comes: while the ray flies and its title shows. */
export const FALLS_MS = 4500
/** After this long the bar stands still. */
export const FOE_MS = 1500
const FLASH_MS = 220
const TRAIL_HOLDS_MS = 600
const TRAIL_ENDS_MS = 1300
const FILLS_MS = 900

/** The bar at the painting's foot, in scene pixels. */
export const BAR = { x0: 280, x1: 760, y0: 389, y1: 399 }
const EDGE = 2.4
const FRAME: Rgb = [150, 122, 70]
const EMPTY: Rgb = [16, 14, 20]
const BLOOD: Rgb = [146, 38, 34]
const BLOOD_TOP: Rgb = [196, 66, 52]
const TRAIL: Rgb = [226, 184, 96]
const FLASH: Rgb = [255, 246, 226]

/** The phases of the work, of the session's own list first: a plan may have been read for another reason. None when there is only one. */
export function groupsOf(items: readonly Item[], plan: Plan | null): Group[] {
  const parents = [...new Set(items.flatMap(i => i.parent ?? []))]
  if (parents.length > 1) {
    const groups = parents.map(name => {
      const own = items.filter(i => i.parent === name)

      return { key: name, name, done: own.filter(i => i.status === 'completed').length, total: own.length, isRunning: own.some(i => i.status === 'in_progress') }
    })
    const open = groups.filter(g => g.done < g.total)
    const current = open.find(g => g.isRunning) ?? open[0]

    return groups.map(({ isRunning: _, ...g }) => ({ ...g, isCurrent: g.key === current?.key }))
  }
  if (plan === null || plan.phases.length < 2) return []
  const current = currentPhase(plan)

  return plan.phases.map((p, i) => ({ key: `${i}:${p.name}`, name: p.name, done: phaseDoneCount(p), total: p.tasks.length, isCurrent: i === current && phaseDoneCount(p) < p.tasks.length }))
}

/** The foe to show after the phases changed or time passed: hit when tasks of its phase are done, replaced once it is beaten or the work moves on. */
export function nextFoe(shown: Foe | null, groups: readonly Group[], now: number): Foe | null {
  const current = groups.find(g => g.isCurrent)
  const fresh = current === undefined ? null : { key: current.key, name: current.name, done: current.done, total: current.total, before: current.total, at: now }
  const own = shown === null ? undefined : groups.find(g => g.key === shown.key)
  if (shown === null || own === undefined) return fresh
  if (own.done > shown.done) return { ...shown, done: own.done, total: own.total, before: Math.min(shown.done, own.total), at: now }
  if (own.done !== shown.done || own.total !== shown.total) return { ...shown, done: own.done, total: own.total, before: own.done, at: 0 }
  if (own.done === own.total) return now - shown.at < FALLS_MS ? shown : fresh

  return own.isCurrent ? shown : fresh
}

/** The name of a bar that stands still, by which a picture with it is kept; undefined while it moves. */
export const restingFoe = ({ done, total, at }: Foe, now: number, isMoving: boolean): string | undefined => (isMoving && now - at < FOE_MS ? undefined : `${done}/${total}`)

/** The bar's health and the trail of what it just lost, as shares of its length, and how white the lost part flashes. */
export function barAt({ done, total, before, at }: Foe, now: number, isMoving = true): { health: number; trail: number; flash: number } {
  const health = clamp01((total - done) / Math.max(1, total))
  const last = clamp01((total - before) / Math.max(1, total))
  const ms = now - at
  if (!isMoving || ms >= FOE_MS) return { health, trail: health, flash: 0 }
  if (health > last) {
    const grown = last + (health - last) * smooth(0, FILLS_MS, ms)

    return { health: grown, trail: grown, flash: 0 }
  }

  return { health, trail: last + (health - last) * smooth(TRAIL_HOLDS_MS, TRAIL_ENDS_MS, ms), flash: 1 - smooth(FLASH_MS / 2, FLASH_MS, ms) }
}

export const foePatch = (view: View): Patch | undefined => patchOver(view, BAR.x0 - 8, BAR.y0 - EDGE, BAR.x1 + 8, BAR.y1 + EDGE)

/** `còn 3 / 8`, or that it fell. */
export const foeCount = ({ done, total }: Foe): string => (done >= total ? 'đã gục' : `còn ${total - done} / ${total}`)

const mix = (a: Rgb, b: Rgb, share: number): Rgb => [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share, a[2] + (b[2] - a[2]) * share]

/** Paints the bar: a thin frame with pointed ends, the health, and what the last hit took. */
export function paintFoe(view: View, patch: Patch, foe: Foe, now: number, isMoving: boolean, out: Uint8Array): void {
  const { health, trail, flash } = barAt(foe, now, isMoving)
  const { width, height } = patchSize(view, patch)
  const ox = view.left - patch.column * view.cellW
  const oy = view.top - patch.row * view.cellH
  const long = BAR.x1 - BAR.x0
  const middle = (BAR.y0 + BAR.y1) / 2
  const half = (BAR.y1 - BAR.y0) / 2
  // on a small picture the frame is still one pixel wide
  const edge = Math.max(EDGE, 1 / view.scale)
  for (let py = 0; py < height; py += 1) {
    const dy = Math.abs((py + 0.5 - oy) / view.scale - middle)
    if (dy > half + edge) continue
    for (let px = 0; px < width; px += 1) {
      const x = (px + 0.5 - ox) / view.scale - BAR.x0
      const beyond = Math.max(-x, x - long)
      if (beyond > 7 - dy) continue
      const at = (py * width + px) * 4
      if (out[at + 3] === 0) continue
      if (dy > half || beyond > 0) cover(out, at, FRAME, 0.85)
      else if (x < health * long) cover(out, at, mix(BLOOD_TOP, BLOOD, smooth(0, 1, ((py + 0.5 - oy) / view.scale - BAR.y0) / (2 * half))), 0.96)
      else if (x < trail * long) cover(out, at, mix(TRAIL, FLASH, flash), 0.96)
      else cover(out, at, EMPTY, 0.8)
    }
  }
}
