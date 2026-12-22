import type { Item, TaskStatus } from '../types'
import { scrolledLines } from './listwindow'
import { truncate } from './style'
import type { PaneLine, Tone } from './style'

const MARKS: Readonly<Record<TaskStatus, string>> = { completed: '✓', in_progress: '●', pending: ' ' }
const TONES: Readonly<Record<TaskStatus, Tone>> = { completed: 'dim', in_progress: 'lamp', pending: 'text' }

/** The item to keep in view: the running one, else the next pending one, else the last. */
function focusOf(items: readonly Item[]): number {
  const running = items.findIndex(i => i.status === 'in_progress')
  if (running !== -1) return running
  const pending = items.findIndex(i => i.status === 'pending')

  return pending === -1 ? Math.max(0, items.length - 1) : pending
}

/** The task list in its own order, one row per task, scrolled to the running one when it is longer than `maxRows`. */
export function taskListLines(items: readonly Item[], maxRows: number, width: number): PaneLine[] {
  return scrolledLines(items, focusOf(items), maxRows, item => ({
    text: truncate(`${MARKS[item.status]} ${item.label}`, width),
    tone: TONES[item.status],
    isBold: item.status === 'in_progress',
  }))
}
