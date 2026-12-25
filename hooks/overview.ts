import type { SessionRow, SessionState } from '../types'
import type { ProgressRecord, RegistryEntry } from './share'

const INTERACTIVE = 'interactive'
/** How much of a session id names it. */
export const ID_PREFIX = 8

const isFinished = (done: number, total: number): boolean => total > 0 && done >= total

/** A permission dialog always waits; an idle session waits when it asks a question, names a next step, or its list has work left. */
function stateOf(status: string, record: ProgressRecord | undefined): SessionState {
  if (record?.waiting === 'permission') return 'waiting'
  if (status === 'busy') return 'busy'
  if (status !== 'idle' || record === undefined) return 'other'
  const hasWorkLeft = record.total > 0 && !isFinished(record.done, record.total)

  return record.asks === true || (record.next ?? '') !== '' || hasWorkLeft ? 'waiting' : 'other'
}

/** What an open permission dialog asks about; the tool's name when the record has it. */
export const waitForPermission = (record: ProgressRecord): string => (record.waitingTool === undefined ? 'Chờ duyệt một thao tác' : `Chờ duyệt: ${record.waitingTool}`)

/** What a waiting session waits for, in the best words its record has. */
function waitForOf(record: ProgressRecord | undefined): string {
  if (record?.waiting === 'permission') return waitForPermission(record)
  const said = record?.next ?? (record?.asks === true ? record.reply : undefined)
  if (said !== undefined) return said

  return record === undefined || record.current === '' ? 'Chờ câu trả lời của bạn' : `Đang dở: ${record.current}`
}

/** What the session of this record waits for if it is idle now; '' when for nothing. */
export const waitForWhenIdle = (record: ProgressRecord): string => (stateOf('idle', record) === 'waiting' ? waitForOf(record) : '')

const RANK: Readonly<Record<SessionState, number>> = { waiting: 0, busy: 1, other: 2 }

function compare(a: SessionRow, b: SessionRow): number {
  if (a.state !== b.state) return RANK[a.state] - RANK[b.state]
  if (a.state === 'waiting') return a.waitSince - b.waitSince
  if (a.state === 'busy') return b.startedAt - a.startedAt

  return a.name.localeCompare(b.name)
}

/** The other interactive sessions, waiting ones first. The own session is the pane's main content, not a row. */
export function buildRows(selfId: string, entries: readonly RegistryEntry[], records: readonly ProgressRecord[]): SessionRow[] {
  const byId = new Map(records.map(r => [r.sessionId, r]))
  const own = entries.find(e => e.sessionId === selfId)

  return entries
    .filter(e => e.sessionId !== selfId && e.kind === INTERACTIVE)
    .map(e => {
      const r = byId.get(e.sessionId)
      const done = r?.done ?? 0
      const total = r?.total ?? 0
      const isAsking = r?.waiting === 'permission'
      const state = stateOf(e.status, r)
      const isWaiting = state === 'waiting'

      return {
        sessionId: e.sessionId,
        name: e.name === '' ? e.sessionId.slice(0, ID_PREFIX) : e.name,
        status: e.status,
        state,
        statusSince: e.statusSince,
        startedAt: e.startedAt,
        hasProgress: r !== undefined,
        done,
        total,
        current: r?.current ?? '',
        account: r?.account ?? e.account ?? '',
        waitKind: isAsking ? ('permission' as const) : isWaiting ? ('answer' as const) : ('' as const),
        waitSince: isAsking ? (r?.waitingSince ?? e.statusSince) : isWaiting ? e.statusSince : 0,
        waitFor: isWaiting ? waitForOf(r) : '',
        ...(e.isFromApp && own !== undefined && own.account === e.account && byId.get(selfId)?.account === r?.account ? { isInSidebar: true as const } : {}),
        ...(r?.files === undefined ? {} : { files: r.files }),
      }
    })
    .sort(compare)
}

/** Sessions whose state was busy at the last poll and is waiting now (idle with work left, a question, or a permission dialog). The first poll (no `before`) is not news. */
export function newlyWaiting(before: ReadonlyMap<string, string> | undefined, rows: readonly SessionRow[]): SessionRow[] {
  if (before === undefined) return []

  return rows.filter(r => r.state === 'waiting' && before.get(r.sessionId) === 'busy')
}

/** `/task-progress-tell <name> <text>`: the first word, or a name in double quotes, picks the session; the rest is the message. */
export function parseTell(args: string): { query: string; text: string } | undefined {
  const match = /^\s*(?:"([^"]+)"|(?!"[^"]+")(\S+))\s+(\S[\s\S]*?)\s*$/.exec(args)
  if (match === null) return undefined
  const [, quoted, word, text = ''] = match

  return { query: quoted ?? word ?? '', text }
}

/** One session whose name (or id) starts with `query`; an exact name wins over longer ones. */
export function resolveTarget(rows: readonly SessionRow[], query: string): { row: SessionRow } | { error: string } {
  const wanted = query.toLowerCase()
  const exact = rows.filter(r => r.name.toLowerCase() === wanted)
  if (exact.length === 1 && exact[0] !== undefined) return { row: exact[0] }
  const matches = rows.filter(r => r.name.toLowerCase().startsWith(wanted) || r.sessionId.toLowerCase().startsWith(wanted))
  if (matches.length === 1 && matches[0] !== undefined) return { row: matches[0] }
  if (matches.length === 0) return { error: `no session starts with "${query}"` }

  return { error: `"${query}" matches: ${matches.map(r => `${r.name} (${r.sessionId.slice(0, ID_PREFIX)})`).join(', ')}` }
}
