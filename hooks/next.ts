import type { Board, FlowTask, SessionRow } from '../types'
import { ageText } from './flow'
import { ruleBetween, truncate } from './style'
import type { Segment } from './style'

/** A title, what to do, and why. */
export const NEXT_ROWS = 3
const TITLE = 'Nên làm tiếp'
/** A session left waiting this long is no longer what the user is in the middle of: the tasks go before it. */
const LEFT_BEHIND_MS = 86_400_000

/** What a press opens: the session to write to, or the task on the board. */
export type NextTarget = { kind: 'session'; row: SessionRow } | { kind: 'task'; key: string }
/** The one thing worth doing now; no `target` when nothing waits for the user. */
export type NextUp = { title: string; why: string; age: string; target?: NextTarget }

const byWait = (a: SessionRow, b: SessionRow): number => a.waitSince - b.waitSince
/** What does not move first, then what has waited longest; a task without a date last. */
const byNeed = (a: FlowTask, b: FlowTask): number => Number(b.isStuck) - Number(a.isStuck) || (a.since || Infinity) - (b.since || Infinity)
const ageSince = (since: number, now: number): string => (since > 0 ? ageText(Math.max(0, now - since)) : '')

function ofSession(row: SessionRow, now: number): NextUp {
  // a dialog is answered in its own session: no message from here can
  const title = row.waitKind === 'permission' ? `Sang phiên ${row.name} để duyệt` : `Trả lời phiên ${row.name}`

  return { title, why: row.waitFor ?? '', age: ageSince(row.waitSince, now), target: { kind: 'session', row } }
}

function ofTask(task: FlowTask, verb: string, now: number): NextUp {
  return { title: `${verb}: ${task.title}`, why: task.status, age: ageSince(task.since, now), target: { kind: 'task', key: task.key } }
}

/**
 * What the user should do next, from the quickest that frees the most: a session stopped at a permission dialog, one that waits
 * for an answer, a task whose turn is the user's, a session left waiting for over a day, a task stuck with somebody else.
 */
export function nextUp(rows: readonly SessionRow[], board: Board | null, now: number): NextUp {
  const waiting = rows.filter(r => r.state === 'waiting').sort(byWait)
  const asking = waiting.find(r => r.waitKind === 'permission')
  const fresh = waiting.find(r => now - r.waitSince < LEFT_BEHIND_MS)
  const session = asking ?? fresh
  if (session !== undefined) return ofSession(session, now)
  const tasks = [...(board?.tasks ?? [])].sort(byNeed)
  const mine = tasks.find(t => t.group === 'you')
  if (mine !== undefined) return ofTask(mine, mine.trail.find(s => s.state === 'now')?.name || 'Làm tiếp', now)
  if (waiting[0] !== undefined) return ofSession(waiting[0], now)
  const held = tasks.find(t => t.group === 'other' && t.isStuck)
  if (held !== undefined) return ofTask(held, 'Nhắc', now)
  const todo = board?.todo ?? 0

  return { title: 'Không có gì đang chờ bạn.', why: todo > 0 ? `Còn ${todo} việc chưa bắt đầu.` : '', age: '' }
}

/** The rows, always as many, so that nothing under them moves when the advice changes; the second one is to be pressed. */
export function nextLines(next: NextUp, width: number): Array<{ cells: Segment[]; target?: NextTarget }> {
  const isDue = next.target !== undefined
  const title: Segment[] = [
    { text: `${TITLE} `, tone: 'text', isBold: true },
    { text: ruleBetween(TITLE, next.age, width), tone: 'track' },
    ...(next.age === '' ? [] : [{ text: ` ${next.age}`, tone: 'lamp' as const }]),
  ]

  return [
    { cells: title },
    { cells: [{ text: truncate(next.title, width), tone: isDue ? 'lamp' : 'muted', isBold: isDue }], ...(next.target === undefined ? {} : { target: next.target }) },
    // a space, as a row of empty text takes no height
    { cells: [{ text: truncate(next.why, width) || ' ', tone: 'muted' }] },
  ]
}
