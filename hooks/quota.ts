import type { AccountQuota, Limit } from '../types'
import { WARN_PERCENT, columnName, readingsFromUsage, resetText } from './gauges'
import { formatDuration } from './progress'
import { GAP } from './style'
import type { Segment } from './style'

const QUOTA_VERSION = 1
/** The longest window: a reading older than this says nothing about any window. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

/** What an account's quota file holds: the windows as the session usage reports them, and when a response reported them. */
export function quotaRecord(limits: readonly Limit[], at: number): string {
  return JSON.stringify({ v: QUOTA_VERSION, at, rateLimits: limits.map(l => ({ kind: l.kind, percentUsed: l.percent, resetsAt: l.resetsAt })) })
}

/** A half-written or foreign file, or one without a figure, reads as none. */
export function parseQuota(raw: string): { at: number; limits: Limit[] } | undefined {
  try {
    const value = JSON.parse(raw) as { v?: unknown; at?: unknown } | null
    if (value === null || value.v !== QUOTA_VERSION || typeof value.at !== 'number') return undefined
    const { limits } = readingsFromUsage(value)

    return limits.length === 0 ? undefined : { at: value.at, limits }
  } catch {
    return undefined
  }
}

const hasReset = (limit: Limit, now: number): boolean => limit.resetsAt !== undefined && Date.parse(limit.resetsAt) <= now

/** One window as `5 giờ 63%`; the figure is void once the window has reset, and a hot one says when it will. */
function limitSegments(limit: Limit, now: number): Segment[] {
  const name: Segment = { text: `${columnName(limit.kind)} `, tone: 'muted' }
  if (hasReset(limit, now)) return [name, { text: 'đã reset', tone: 'dim' }]
  if (limit.percent < WARN_PERCENT) return [name, { text: `${limit.percent}%`, tone: 'text' }]
  const left = resetText(limit.resetsAt, now)

  return [name, { text: `${limit.percent}%${left === undefined ? '' : ` (reset ${left})`}`, tone: 'warn' }]
}

/** One line per other account: its label and windows, and at the right edge how old the reading is (left out when there is no room). */
export function otherQuotaRows(quotas: readonly AccountQuota[], now: number, width: number): Segment[][] {
  return quotas
    .filter(q => !q.isOwn && q.account !== '' && q.limits.length > 0 && now - q.at <= MAX_AGE_MS)
    .map(q => {
      const figures = q.limits.flatMap((limit, i): Segment[] => [...(i === 0 ? [] : [{ text: ' '.repeat(GAP), tone: 'muted' as const }]), ...limitSegments(limit, now)])
      const cells: Segment[] = [{ text: `${q.account} `, tone: 'dim' }, ...figures]
      const age = `${formatDuration(Math.max(0, now - q.at))} trước`
      const free = width - cells.reduce((sum, c) => sum + c.text.length, 0) - age.length

      return free < GAP ? cells : [...cells, { text: `${' '.repeat(free)}${age}`, tone: 'dim' as const }]
    })
}

/** The figures with their bars behind them, for a pane without a row for the bars. */
export function barsBehind(figures: readonly Segment[], bars: readonly Segment[]): Segment[] {
  const cells = bars.flatMap(({ text, tone }) => [...text].map(c => (c === ' ' ? undefined : tone === 'track' ? ('rest' as const) : tone === 'warn' ? ('hot' as const) : ('full' as const))))
  let at = 0

  return figures.flatMap(({ text, tone }) => {
    const pieces: Segment[] = []
    for (const char of text) {
      const fill = cells[at]
      at += 1
      const last = pieces.at(-1)
      if (last !== undefined && last.fill === fill) pieces[pieces.length - 1] = { ...last, text: last.text + char }
      // a name on the filled part is as light as the figure, or it could not be read
      else pieces.push({ text: char, tone: fill === 'full' || fill === 'hot' ? (tone === 'muted' ? 'text' : tone) : tone, ...(fill === undefined ? {} : { fill }) })
    }

    return pieces
  })
}

/** The quota rows a short pane keeps: the bars move behind the figures first, then the reset times go, then the other accounts, the own figures last. */
export function fitQuota(own: readonly Segment[][], others: readonly Segment[][], rows: number): Segment[][] {
  const all = [...own, ...others]
  if (rows >= all.length) return all
  const [figures, bars, resets] = own
  const first = figures === undefined ? [] : [bars === undefined ? figures : barsBehind(figures, bars)]
  const withResets = [...first, ...(resets === undefined ? [] : [resets]), ...others]

  return rows >= withResets.length ? withResets : [...first, ...others].slice(0, Math.max(0, rows))
}

/** The windows to draw for the session's own account: what any of its sessions reported last, else this session's own reading. */
export function ownLimits(quotas: readonly AccountQuota[], reading: readonly Limit[]): Limit[] {
  return [...(quotas.find(q => q.isOwn)?.limits ?? reading)]
}
