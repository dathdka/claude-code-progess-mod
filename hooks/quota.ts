import type { AccountQuota, Limit } from '../types'
import { WARN_PERCENT, columnName, readingsFromUsage, resetText } from './gauges'
import { CHROME_ROWS, MIN_LIST_ROWS } from './layout'
import { formatDuration } from './progress'
import { GAP } from './style'
import type { Segment } from './style'

const QUOTA_VERSION = 1
/** The section's title and the blank row above it. */
export const QUOTA_FRAME_ROWS = 2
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

/** One line per other account; see `accountRows`. */
export const otherQuotaRows = (quotas: readonly AccountQuota[], now: number, width: number): Segment[][] => accountRows(quotas.filter(q => !q.isOwn), now, width)

/** One line per account: its label (the session's own stands out) and windows, and at the right edge how old the reading is (left out when there is no room). */
export function accountRows(quotas: readonly AccountQuota[], now: number, width: number): Segment[][] {
  return quotas
    .filter(q => q.account !== '' && q.limits.length > 0 && now - q.at <= MAX_AGE_MS)
    .map(q => {
      const figures = q.limits.flatMap((limit, i): Segment[] => [...(i === 0 ? [] : [{ text: ' '.repeat(GAP), tone: 'muted' as const }]), ...limitSegments(limit, now)])
      const cells: Segment[] = [q.isOwn ? { text: `${q.account} `, tone: 'text', isBold: true } : { text: `${q.account} `, tone: 'dim' }, ...figures]
      const age = `${formatDuration(Math.max(0, now - q.at))} trước`
      const free = width - cells.reduce((sum, c) => sum + c.text.length, 0) - age.length

      return free < GAP ? cells : [...cells, { text: `${' '.repeat(free)}${age}`, tone: 'dim' as const }]
    })
}

/** The rows of the section for a pane of `bodyRows`. They depend on nothing else the pane shows, so the section never comes and goes: only a pane too low for it and a short list loses the other accounts, then the own figures. */
export function quotaRowsFor(rows: readonly Segment[][], bodyRows: number): Segment[][] {
  return rows.slice(0, Math.max(0, bodyRows - CHROME_ROWS - MIN_LIST_ROWS - QUOTA_FRAME_ROWS))
}

/** The windows to draw for the session's own account: what any of its sessions reported last, else this session's own reading. */
export function ownLimits(quotas: readonly AccountQuota[], reading: readonly Limit[]): Limit[] {
  return [...(quotas.find(q => q.isOwn)?.limits ?? reading)]
}
