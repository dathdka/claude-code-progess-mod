import type { Omen } from '../types'

/** The session's cost at a moment. */
export type Spent = { at: number; usd: number }

const WINDOW_MS = 60_000
/** Dollars a minute from which the tree sheds a few, more, and many leaves. Guesses: tune them to what feels right. */
const STEPS: ReadonlyArray<{ from: number; leaves: Omen['leaves'] }> = [{ from: 1, leaves: 3 }, { from: 0.3, leaves: 2 }]

/** The session's cost so far in the usage's answer; undefined without one. */
export function spentOf(usage: unknown): number | undefined {
  const usd = (usage as { cost?: { usd?: unknown } | null } | null | undefined)?.cost?.usd

  return typeof usd === 'number' && Number.isFinite(usd) ? usd : undefined
}

/** One more reading; those older than the window go, but for the last of them, which says what was spent before it. A cost that fell is another session's: the count starts anew. */
export function withSpent(readings: readonly Spent[], next: Spent): Spent[] {
  const last = readings.at(-1)
  if (last !== undefined && next.usd < last.usd) return [next]
  const inside = readings.filter(r => next.at - r.at < WINDOW_MS)
  const before = readings.filter(r => next.at - r.at >= WINDOW_MS).at(-1)

  return [...(before === undefined ? [] : [before]), ...inside, next]
}

/** How thick the leaves fall for what the last minute cost. */
export function leavesFor(readings: readonly Spent[]): Omen['leaves'] {
  const cost = (readings.at(-1)?.usd ?? 0) - (readings[0]?.usd ?? 0)
  if (cost <= 0) return 0

  return STEPS.find(s => cost >= s.from)?.leaves ?? 1
}
