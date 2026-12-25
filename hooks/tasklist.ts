import type { Item, TaskStatus } from '../types'
import { scrolledLines } from './listwindow'
import { withCount } from './style'
import type { PaneLine, Tone } from './style'

const MARKS: Readonly<Record<TaskStatus, string>> = { completed: '✓', in_progress: '●', pending: '○' }
const TONES: Readonly<Record<TaskStatus, Tone>> = { completed: 'dim', in_progress: 'lamp', pending: 'text' }

const CHILD_INDENT = '  '

/** One row of the list: a task (indented under its parent), or a parent with its tasks' count. */
type Row = { label: string; status: TaskStatus; indent: string; count: string }

const isDone = (item: Item): boolean => item.status === 'completed'

/** A parent runs while one of its tasks does, and is done once all are. */
function parentStatus(children: readonly Item[]): TaskStatus {
  if (children.some(c => c.status === 'in_progress')) return 'in_progress'

  return children.every(isDone) ? 'completed' : 'pending'
}

const taskRow = (item: Item, indent: string): Row => ({ label: item.label, status: item.status, indent, count: '' })

/** The rows in list order: tasks of one parent stand under it where the first of them is, and a finished parent folds to its own row. */
function rowsOf(items: readonly Item[]): Row[] {
  return items.flatMap((item, index) => {
    const { parent } = item
    if (parent === undefined) return [taskRow(item, '')]
    if (items.findIndex(i => i.parent === parent) !== index) return []
    const children = items.filter(i => i.parent === parent)
    const status = parentStatus(children)
    const head: Row = { label: parent, status, indent: '', count: `${children.filter(isDone).length} / ${children.length}` }

    return status === 'completed' ? [head] : [head, ...children.map(c => taskRow(c, CHILD_INDENT))]
  })
}

/** The row to keep in view: the running task, else the next pending one, else the last row. */
function focusOf(rows: readonly Row[]): number {
  const find = (status: TaskStatus) => rows.findIndex(r => r.count === '' && r.status === status)
  const running = find('in_progress')
  if (running !== -1) return running
  const pending = find('pending')

  return pending === -1 ? Math.max(0, rows.length - 1) : pending
}

const ALL_DONE: PaneLine = { text: 'Đã xong hết.', tone: 'muted', isBold: false }

/** The task list in its own order, one row per task and per parent, scrolled to the running task when it is longer than `maxRows`. With `isOpenOnly` what is done is left to the header's count. */
export function taskListLines(items: readonly Item[], maxRows: number, width: number, isOpenOnly = false): PaneLine[] {
  const rows = rowsOf(items).filter(r => !isOpenOnly || r.status !== 'completed')
  if (rows.length === 0 && items.length > 0) return [ALL_DONE]

  return scrolledLines(rows, focusOf(rows), maxRows, row => {
    const isParent = row.count !== ''
    const isRunning = row.status === 'in_progress'

    return {
      text: withCount(`${row.indent}${MARKS[row.status]} ${row.label}`, row.count, width),
      // the one gold row is the running task, not the part it belongs to
      tone: isParent && isRunning ? 'text' : TONES[row.status],
      isBold: isRunning,
    }
  })
}
