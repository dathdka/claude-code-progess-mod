import type { Boss } from '../types'
import { FALLS_MS } from './champion'
import type { Group } from './foe'

/** A phase shorter than this is no work for a dragon. */
const MIN_TASKS = 2
const MIN_PHASES = 2

const isDone = (g: Group): boolean => g.done >= g.total

/** The dragon after the phases changed or time passed: it lands on the last open phase, is hit when tasks of it are done, and stays until the phase is done or gone. */
export function nextBoss(shown: Boss | null, groups: readonly Group[], now: number): Boss | null {
  const own = shown === null ? undefined : groups.find(g => g.key === shown.key)
  if (shown === null || own === undefined) return landing(groups, now)
  if (shown.fallsAt !== 0) return now - shown.fallsAt < FALLS_MS ? shown : landing(groups, now)
  if (isDone(own)) return { ...shown, done: own.done, fallsAt: now }
  if (own.done > shown.done) return { ...shown, done: own.done, hitAt: now }

  return own.done < shown.done ? { ...shown, done: own.done } : shown
}

function landing(groups: readonly Group[], now: number): Boss | null {
  const open = groups.filter(g => !isDone(g))
  const last = open[0]
  if (groups.length < MIN_PHASES || last === undefined || open.length > 1 || last.total < MIN_TASKS) return null

  return { key: last.key, done: last.done, comesAt: now, hitAt: 0, fallsAt: 0 }
}
