import type { SessionRow, SessionState } from '../types'
import { formatDuration } from './progress'
import { GAP, truncate } from './style'
import type { Segment } from './style'

export type GroupId = 'waiting' | 'busy' | 'finished'
/** One line and the session it tells of; `press` is the waiting session a press on it writes to. */
export type SessionLine = { cells: Segment[]; about: string; press?: SessionRow }
/** The other sessions in one state: how many there are, and the lines of those shown. */
export type SessionGroup = { id: GroupId; title: string; count: number; lines: SessionLine[] }

const GROUP_OF: Readonly<Record<SessionState, GroupId>> = { waiting: 'waiting', busy: 'busy', other: 'finished' }
const GROUPS: ReadonlyArray<{ id: GroupId; title: string; max: number }> = [
  { id: 'waiting', title: 'Chờ bạn', max: 5 },
  { id: 'busy', title: 'Đang chạy', max: 5 },
  { id: 'finished', title: 'Đã xong', max: 3 },
]

/** The columns every group shares: the account labels', and the whole width. */
type Widths = { label: number; full: number }

const ageOf = (since: number, now: number): string => (since > 0 ? formatDuration(now - since) : '')

/** The account label, the name, and `right` at the edge; the name is cut, never `right`. */
function nameLine(row: SessionRow, right: string, widths: Widths, tones: { name: Segment['tone']; right: Segment['tone'] }, isBold = false): Segment[] {
  const end = right === '' ? '' : `${' '.repeat(GAP)}${right}`
  const room = Math.max(0, widths.full - widths.label - end.length)

  return [
    { text: row.account.padEnd(widths.label), tone: 'dim' },
    { text: truncate(row.name, room).padEnd(room), tone: tones.name, isBold },
    { text: end, tone: tones.right },
  ]
}

function linesOf(id: GroupId, row: SessionRow, now: number, widths: Widths): SessionLine[] {
  if (id === 'waiting') {
    // a row kept in the session's state by an older version has no `waitFor` until the next poll
    const waitFor = row.waitFor ?? ''

    return [
      { cells: nameLine(row, ageOf(row.waitSince, now), widths, { name: 'lamp', right: 'lamp' }, true), about: row.sessionId, press: row },
      { cells: [{ text: `${' '.repeat(widths.label)}${truncate(waitFor, Math.max(0, widths.full - widths.label))}`, tone: 'text' }], about: row.sessionId },
    ]
  }
  if (id === 'busy') return [{ cells: nameLine(row, row.hasProgress && row.total > 0 ? `${row.done} / ${row.total}` : '', widths, { name: 'muted', right: 'muted' }), about: row.sessionId }]
  const status = row.status === 'idle' ? '' : row.status === '' ? '?' : row.status

  return [{ cells: nameLine(row, [status, ageOf(row.statusSince, now)].filter(t => t !== '').join(' '), widths, { name: 'dim', right: 'dim' }), about: row.sessionId }]
}

/** The session in one row for the desktop app: its name, what it waits for, and what stands at the edge. Its account is told by its card. */
function oneRow(id: GroupId, row: SessionRow, now: number, widths: Widths): SessionLine[] {
  const [, , right] = linesOf(id, row, now, widths)[0]?.cells ?? []
  const isWaiting = id === 'waiting'
  const cells: Segment[] = [
    { text: row.name, tone: id === 'finished' ? 'muted' : 'text' },
    { text: isWaiting ? (row.waitFor ?? '') : '', tone: 'muted' },
    { text: right?.text.trim() ?? '', tone: isWaiting ? 'lamp' : 'muted' },
  ]

  return [{ cells, about: row.sessionId, ...(isWaiting ? { press: row } : {}) }]
}

/** The rows without what the desktop app's own sidebar lists: of its sessions only those that wait stay, as the pane says for what. */
export const besideSidebar = (rows: readonly SessionRow[]): SessionRow[] => rows.filter(r => r.isInSidebar !== true || GROUP_OF[r.state] === 'waiting')

/** The other sessions grouped by state, in the order the user needs them; a group without sessions is left out. With `isOneRow` each takes one row of three cells, for the desktop app. */
export function sessionGroups(rows: readonly SessionRow[], now: number, width: number, isOneRow = false): SessionGroup[] {
  const longest = Math.max(0, ...rows.map(r => r.account.length))
  const widths = { label: longest === 0 ? 0 : longest + 1, full: width }

  return GROUPS.flatMap(({ id, title, max }) => {
    const members = rows.filter(r => GROUP_OF[r.state] === id)

    return members.length === 0 ? [] : [{ id, title, count: members.length, lines: members.slice(0, max).flatMap(r => (isOneRow ? oneRow : linesOf)(id, r, now, widths)) }]
  })
}
