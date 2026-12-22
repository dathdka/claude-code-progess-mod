import type { Limit, Readings } from '../types'
import { GAP, barParts, truncate } from './style'
import type { Segment } from './style'

/** Percent at which a figure turns to the warning tone and the context toast fires. */
export const WARN_PERCENT = 80
/** The context alarm re-arms once the fill falls below this. */
export const REARM_PERCENT = 70
/** A quota window at or above this raises one toast per window. */
export const LIMIT_TOAST_PERCENT = 90
/** The narrowest column that holds `Context 100%`. */
const MIN_COLUMN = 12
const MS_PER_MINUTE = 60_000
const MINUTES_PER_HOUR = 60
const KINDS: ReadonlyArray<Limit['kind']> = ['five_hour', 'seven_day']
const NAMES: Readonly<Record<Limit['kind'], string>> = { five_hour: '5h', seven_day: '7d' }
const COLUMN_NAMES: Readonly<Record<Limit['kind'], string>> = { five_hour: '5 giờ', seven_day: '7 ngày' }

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const clamp = (value: number): number => Math.min(100, Math.max(0, Math.round(value)))
const asObject = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

/** A window's short name, for the toasts. */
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

/** A window's name in the quota section. */
export const columnName = (kind: Limit['kind']): string => COLUMN_NAMES[kind]

/** Time until `resetsAt`, rounded up to whole minutes: `40m`, `2h10m`; undefined when missing, junk or past. */
export function resetText(resetsAt: string | undefined, now: number): string | undefined {
  if (resetsAt === undefined) return undefined
  const at = Date.parse(resetsAt)
  if (Number.isNaN(at) || at <= now) return undefined
  const minutes = Math.ceil((at - now) / MS_PER_MINUTE)
  if (minutes < MINUTES_PER_HOUR) return `${minutes}m`

  return `${Math.floor(minutes / MINUTES_PER_HOUR)}h${String(minutes % MINUTES_PER_HOUR).padStart(2, '0')}m`
}

type Column = { name: string; percent: number; reset: string | undefined }

/** The columns that fit `width`, the first always: a narrow pane drops the 7-day window, then the 5-hour one. */
function columnsFor(readings: Readings, now: number, width: number, account: string): Column[] {
  const lead = account === '' ? '' : `${account} `
  const all: Column[] = [
    ...(readings.context === undefined ? [] : [{ name: 'Context', percent: readings.context, reset: undefined }]),
    ...readings.limits.map(l => ({ name: `${lead}${COLUMN_NAMES[l.kind]}`, percent: l.percent, reset: l.percent >= WARN_PERCENT ? resetText(l.resetsAt, now) : undefined })),
  ]
  const fitting = Math.floor((width + GAP) / (MIN_COLUMN + GAP))

  return all.slice(0, Math.max(1, fitting))
}

/**
 * The quota section as rows of coloured pieces, one column per reading: its name and figure, a bar under them, and, when a hot
 * window reports it, the time until it resets. `account` labels the windows when
 * other accounts are shown too. No rows without a reading.
 */
export function quotaRows(readings: Readings, now: number, width: number, account = ''): Segment[][] {
  const shown = columnsFor(readings, now, width, account)
  if (shown.length === 0) return []
  const base = Math.floor((width - GAP * (shown.length - 1)) / shown.length)
  // the last column takes the cells left by the division, so it ends at the edge
  const lastWidth = width - (base + GAP) * (shown.length - 1)
  const row = (draw: (column: Column, room: number, isHot: boolean) => Segment[]): Segment[] =>
    shown.flatMap((column, i) => {
      const cells = draw(column, i === shown.length - 1 ? lastWidth : base, column.percent >= WARN_PERCENT)

      return i === 0 ? cells : [{ text: ' '.repeat(GAP), tone: 'muted' as const }, ...cells]
    })
  const figures = row(({ name, percent }, room, isHot) => {
    const figure = `${percent}%`
    const nameRoom = Math.max(0, room - figure.length)

    return [{ text: truncate(name, nameRoom).padEnd(nameRoom), tone: 'muted' }, { text: figure, tone: isHot ? 'warn' : 'text' }]
  })
  const bars = row(({ percent }, room, isHot) => {
    const { filled, rest } = barParts(percent, room)

    return [{ text: filled, tone: isHot ? 'warn' : 'muted' }, { text: rest, tone: 'track' }]
  })
  const resets = row(({ reset }, room) => [{ text: truncate(reset === undefined ? '' : `reset ${reset}`, room).padStart(room), tone: 'warn' }])

  return shown.some(c => c.reset !== undefined) ? [figures, bars, resets] : [figures, bars]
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
