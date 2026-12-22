import type { Limit, Readings } from '../types'
import { GAP, leftWidth } from './style'

export type Segment = { text: string; tone: 'muted' | 'warn' }

/** Percent at which a figure turns to the warning tone and the context toast fires. */
export const WARN_PERCENT = 80
/** The context alarm re-arms once the fill falls below this. */
export const REARM_PERCENT = 70
/** A quota window at or above this raises one toast per window. */
export const LIMIT_TOAST_PERCENT = 90
/** Between two figures when the line has no width to fill. */
const LOOSE_GAP = '   '
const MS_PER_MINUTE = 60_000
const MINUTES_PER_HOUR = 60
const KINDS: ReadonlyArray<Limit['kind']> = ['five_hour', 'seven_day']
const NAMES: Readonly<Record<Limit['kind'], string>> = { five_hour: '5h', seven_day: '7d' }

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const clamp = (value: number): number => Math.min(100, Math.max(0, Math.round(value)))
const asObject = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

export const limitName = (kind: Limit['kind']): string => NAMES[kind]

/** The gauges from `$.session.usage()`'s answer; anything that is not a number in the expected place is left out. */
export function readingsFromUsage(usage: unknown): Readings {
  const root = asObject(usage)
  const context = asObject(root.context)
  let fill: number | undefined
  if (isNumber(context.percent)) fill = clamp(context.percent)
  else if (isNumber(context.tokens) && isNumber(context.window) && context.window > 0) {
    fill = clamp((context.tokens / context.window) * 100)
  }
  const limits: Limit[] = []
  for (const kind of KINDS) {
    const entry = Array.isArray(root.rateLimits) ? root.rateLimits.map(asObject).find(e => e.kind === kind) : undefined
    if (entry === undefined || !isNumber(entry.percentUsed)) continue
    limits.push({ kind, percent: clamp(entry.percentUsed), resetsAt: typeof entry.resetsAt === 'string' ? entry.resetsAt : undefined })
  }

  return { context: fill, limits }
}

/** Time until `resetsAt`, rounded up to whole minutes: `40m`, `2h10m`; undefined when missing, junk or past. */
export function resetText(resetsAt: string | undefined, now: number): string | undefined {
  if (resetsAt === undefined) return undefined
  const at = Date.parse(resetsAt)
  if (Number.isNaN(at) || at <= now) return undefined
  const minutes = Math.ceil((at - now) / MS_PER_MINUTE)
  if (minutes < MINUTES_PER_HOUR) return `${minutes}m`

  return `${Math.floor(minutes / MINUTES_PER_HOUR)}h${String(minutes % MINUTES_PER_HOUR).padStart(2, '0')}m`
}

const figure = (label: string, percent: number, reset?: string): Segment => ({
  text: `${label} ${percent}%${reset === undefined ? '' : `, reset ${reset}`}`,
  tone: percent >= WARN_PERCENT ? 'warn' : 'muted',
})

function figuresOf(readings: Readings, now: number, limits: readonly Limit[], isResetShown: boolean): Segment[] {
  return [
    ...(readings.context === undefined ? [] : [figure('context', readings.context)]),
    ...limits.map(l => figure(limitName(l.kind), l.percent, isResetShown && l.percent >= WARN_PERCENT ? resetText(l.resetsAt, now) : undefined)),
  ]
}

const spaces = (count: number): Segment => ({ text: ' '.repeat(count), tone: 'muted' })

/** The figures spread over `width` like the pane's other lines: first column, second column, right edge. Undefined when they do not fit. */
function spread(figures: readonly Segment[], width: number): Segment[] | undefined {
  const [first, second, third] = figures
  if (first === undefined) return undefined
  if (!Number.isFinite(width)) return figures.flatMap((f, i) => (i === 0 ? [f] : [{ text: LOOSE_GAP, tone: 'muted' as const }, f]))
  if (second === undefined) return first.text.length <= width ? [first] : undefined
  if (third === undefined) {
    const gap = width - first.text.length - second.text.length

    return gap < GAP ? undefined : [first, spaces(gap), second]
  }
  const firstGap = Math.max(GAP, leftWidth(width) - first.text.length)
  const secondGap = width - first.text.length - firstGap - second.text.length - third.text.length

  return secondGap < GAP ? undefined : [first, spaces(firstGap), second, spaces(secondGap), third]
}

/**
 * The gauges line as coloured pieces, or undefined when there is nothing to show. A line wider than `width`
 * gives up its reset times first, then the 7d window, then the 5h one; the context figure stays.
 */
export function formatGauges(readings: Readings, now: number, width = Number.POSITIVE_INFINITY): Segment[] | undefined {
  const tries = [
    figuresOf(readings, now, readings.limits, true),
    figuresOf(readings, now, readings.limits, false),
    figuresOf(readings, now, readings.limits.slice(0, 1), false),
    figuresOf(readings, now, [], false),
  ]
  for (const figures of tries) {
    const line = spread(figures, width)
    if (line !== undefined) return line
  }
  const first = tries[1]?.[0]

  return first === undefined ? undefined : [first]
}

/** One alarm per crossing of 80%: fires when armed and at or above it, re-arms below 70%, nothing in between. */
export function contextAlarm(isArmed: boolean, percent: number | undefined): { isArmed: boolean; shouldFire: boolean } {
  if (percent === undefined) return { isArmed, shouldFire: false }
  if (isArmed && percent >= WARN_PERCENT) return { isArmed: false, shouldFire: true }
  if (!isArmed && percent < REARM_PERCENT) return { isArmed: true, shouldFire: false }

  return { isArmed, shouldFire: false }
}

/** A reset time this much later than the announced one is a new window; less is the same window as reported with jitter. */
const NEW_WINDOW_MS = 10 * MS_PER_MINUTE
const NO_RESET = -1

/**
 * The limits at or above 90% not yet announced for their current window, and the announced map to keep (one entry per kind:
 * the reset time announced, or -1 when none was reported). A limit that falls below 90% is forgotten, so it can announce again.
 */
export function freshLimitAlerts(announced: ReadonlyMap<string, number>, limits: readonly Limit[]): { fresh: Limit[]; announced: ReadonlyMap<string, number> } {
  const next = new Map(announced)
  const fresh: Limit[] = []
  for (const limit of limits) {
    if (limit.percent < LIMIT_TOAST_PERCENT) {
      next.delete(limit.kind)
      continue
    }
    const parsed = limit.resetsAt === undefined ? Number.NaN : Date.parse(limit.resetsAt)
    const reset = Number.isNaN(parsed) ? NO_RESET : parsed
    const before = next.get(limit.kind)
    if (before === undefined || (reset !== NO_RESET && reset > before + NEW_WINDOW_MS)) {
      fresh.push(limit)
      next.set(limit.kind, reset)
    }
  }

  return { fresh, announced: next }
}
