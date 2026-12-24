import type { Limit, Readings } from '../types'
import { GAP, truncate } from './style'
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

type Column = { name: string; percent: number | undefined }

const UNKNOWN = '–'
const isHot = (percent: number | undefined): boolean => percent !== undefined && percent >= WARN_PERCENT
const windowName = (kind: Limit['kind'], account: string): string => `${account === '' ? '' : `${account} `}${COLUMN_NAMES[kind]}`

/**
 * The columns that fit `width`, the first always: a narrow pane drops the 7-day window, then the 5-hour one. A context not known yet
 * (a session before its first response) keeps its column, so the windows do not move when it comes; alone it would take the only one.
 */
function columnsFor({ context, limits }: Readings, width: number, account: string): Column[] {
  if (context === undefined && limits.length === 0) return []
  const fitting = Math.max(1, Math.floor((width + GAP) / (MIN_COLUMN + GAP)))
  const windows = limits.map(l => ({ name: windowName(l.kind, account), percent: l.percent }))

  return [...(context === undefined && fitting === 1 ? [] : [{ name: 'Context', percent: context }]), ...windows].slice(0, fitting)
}

/** One column: the name, the figure at its right edge, and the bar behind the two. */
function columnCells({ name, percent }: Column, room: number): Segment[] {
  const figure = percent === undefined ? UNKNOWN : `${percent}%`
  const nameRoom = Math.max(0, room - figure.length)
  const filled = Math.round(((percent ?? 0) / 100) * room)
  const full = isHot(percent) ? ('hot' as const) : ('full' as const)
  const figureTone = percent === undefined ? 'muted' : isHot(percent) ? 'warn' : 'text'
  // a name on the filled part is as light as the figure, or it could not be read
  const piece = (text: string, from: number, lit: Segment['tone'], bare: Segment['tone']): Segment[] => {
    const cut = Math.max(0, filled - from)

    return [{ text: text.slice(0, cut), tone: lit, fill: full }, { text: text.slice(cut), tone: bare, fill: 'rest' as const }].filter(s => s.text !== '')
  }

  return [...piece(truncate(name, nameRoom).padEnd(nameRoom), 0, 'text', 'muted'), ...piece(figure, nameRoom, figureTone, figureTone)]
}

/**
 * The own figures as one row of coloured pieces, a column per reading. It has this one form in every pane, so the section never changes
 * its height or its look. `account` labels the windows when other accounts are shown too. Empty without a reading.
 */
export function quotaRow(readings: Readings, width: number, account = ''): Segment[] {
  const shown = columnsFor(readings, width, account)
  const base = Math.floor((width - GAP * (shown.length - 1)) / shown.length)
  // the last column takes the cells left by the division, so it ends at the edge
  const lastWidth = width - (base + GAP) * (shown.length - 1)

  return shown.flatMap((column, i) => [
    ...(i === 0 ? [] : [{ text: ' '.repeat(GAP), tone: 'muted' as const }]),
    ...columnCells(column, i === shown.length - 1 ? lastWidth : base),
  ])
}

/** When the hot windows reset, for the section's title, where it takes no row: all of them in `room` cells, else the one that resets first, else ''. */
export function resetNote(limits: readonly Limit[], now: number, room: number, account: string): string {
  const notes = limits.flatMap(l => {
    const left = isHot(l.percent) ? resetText(l.resetsAt, now) : undefined

    return left === undefined ? [] : [{ at: Date.parse(l.resetsAt ?? ''), text: `${windowName(l.kind, account)} reset ${left}` }]
  })
  const first = [...notes].sort((a, b) => a.at - b.at)[0]

  return [notes.map(n => n.text).join(', '), first?.text ?? ''].find(text => text.length <= room) ?? ''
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
