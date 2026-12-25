import type { Show, ShowKind } from '../types'
import { showEnds, showOf } from './fireworks'
import { RISE_MS } from './rise'

/** A show that is due and waits for its turn, or for somebody to look. `title` is the toast that goes with it, '' for none. */
export type Due = { kind: ShowKind; from: number; to: number; title: string; foundAt: number }

/** The order shows that wait are played in. */
const ORDER: readonly ShowKind[] = ['ray', 'felled', 'awaken', 'pact', 'rise', 'fireworks']
/** What the awakening says already. */
const IN_AWAKENING: readonly ShowKind[] = ['ray', 'felled']
/** Shows wait for the user to look at the window, but not longer than this. */
export const SHOW_WAIT_MS = 3_600_000
/** The pictures of a show are mounted with the first redraw: it starts after that. */
export const SETTLE_MS = 200

export const RAY_MS = 1700
export const FELLED_MS = 3000
export const AWAKEN_MS = 5200

export function showLasts({ kind, seed }: Show): number {
  if (kind === 'ray') return RAY_MS
  if (kind === 'felled') return FELLED_MS
  if (kind === 'pact' || kind === 'rise') return RISE_MS

  return kind === 'awaken' ? AWAKEN_MS : showEnds(showOf(seed))
}

/** One more show is due: one of a kind waits, and rays become a single one over all the windows they light. */
export function withDue(waiting: readonly Due[], due: Due): Due[] {
  const isAwakening = [...waiting, due].some(d => d.kind === 'awaken')
  const last = waiting.find(d => d.kind === due.kind)
  const merged = last === undefined ? due : { ...due, from: Math.min(last.from, due.from) }

  return [...waiting.filter(d => d.kind !== due.kind), merged].filter(d => !isAwakening || !IN_AWAKENING.includes(d.kind))
}

/** The show to play now and those that go on waiting; what waited too long is dropped. */
export function nextDue(waiting: readonly Due[], now: number): { due: Due | undefined; rest: Due[] } {
  const fresh = waiting.filter(d => now - d.foundAt < SHOW_WAIT_MS)
  const due = ORDER.map(kind => fresh.find(d => d.kind === kind)).find(d => d !== undefined)

  return { due, rest: fresh.filter(d => d !== due) }
}

/** A show kept by a version that knew fireworks only has no kind. */
export function knownShow(show: Show | null): Show | null {
  return show === null || (ORDER as readonly unknown[]).includes(show.kind) ? show : { ...show, kind: 'fireworks', from: 0, to: 0 }
}
