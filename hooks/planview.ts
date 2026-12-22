import type { Phase, Plan, PlanTask } from '../types'
import { hiddenBelow } from './listwindow'
import { phaseDoneCount } from './plan'
import { truncate, withCount } from './style'
import type { PaneLine, Tone } from './style'

/** The focus returns to the current phase this long after the last press on a phase. */
export const FOCUS_RETURN_MS = 60_000
/** Rows kept for the open phase's tasks before the phase list scrolls. */
const MIN_TASK_ROWS = 4
const TASK_INDENT = 4
const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫'

/** A phase's number as the toasts write it. */
export const phaseNumber = (index: number): string => CIRCLED[index] ?? String(index + 1)

/** The phase the pane opens: the user's pick for a minute after a press (kept inside the plan), else the current phase. */
export function shownFocus(focus: number | null, pressedAt: number, now: number, current: number, count: number): number {
  const last = Math.max(0, count - 1)
  const base = focus !== null && now - pressedAt <= FOCUS_RETURN_MS ? focus : current

  return Math.min(last, Math.max(0, base))
}

const taskLine = (task: PlanTask, width: number): PaneLine => ({ text: truncate(`${task.isDone ? '✓' : ' '} ${task.name}`, width), tone: task.isDone ? 'dim' : 'text', isBold: false })

/**
 * The tasks of one phase in `maxRows` rows: finished tasks before the current one collapse into one line plus the last
 * finished one, the current task is marked, the next ones follow, and the last row counts the rest. A tiny budget drops the head first.
 */
export function taskLines(plan: Plan, focus: number, maxRows: number, width: number): PaneLine[] {
  const tasks = plan.phases[focus]?.tasks ?? []
  const rows = Math.max(1, maxRows)
  const index = tasks.findIndex(t => !t.isDone)
  const current = tasks[index]
  if (current === undefined) return [{ text: truncate(`✓ cả ${tasks.length} việc đã xong`, width), tone: 'dim', isBold: false }]

  const before = tasks[index - 1]
  const count = current.total > 1 ? `${current.done} / ${current.total}` : ''
  const head: PaneLine[] = [
    ...(index >= 2 ? [{ text: truncate(`✓ ${index - 1} việc đã xong`, width), tone: 'dim' as const, isBold: false }] : []),
    ...(before === undefined ? [] : [taskLine(before, width)]),
    { text: withCount(`● ${current.name}`, count, width), tone: 'lamp', isBold: true },
  ]
  if (head.length >= rows) return head.slice(head.length - rows)

  const rest = tasks.slice(index + 1)
  const room = rows - head.length
  if (rest.length <= room) return [...head, ...rest.map(t => taskLine(t, width))]

  return [...head, ...rest.slice(0, room - 1).map(t => taskLine(t, width)), hiddenBelow(rest.length - (room - 1))]
}

/** One phase's row: its state, name and task count. The open current phase leaves the dot to its running task. */
function phaseLine(phase: Phase, index: number, focus: number, current: number, width: number): PaneLine {
  const done = phaseDoneCount(phase)
  const total = phase.tasks.length
  const isDone = done === total
  const mark = isDone ? '✓' : index === current && index !== focus ? '●' : ' '
  const tone: Tone = !isDone && index === current ? 'lamp' : isDone && index !== focus ? 'dim' : 'text'

  return { text: withCount(`${mark} ${phase.name}`, `${done} / ${total}`, width), tone, isBold: index === focus, phase: index }
}

/** The plan as an outline: one row per phase, the phase at `focus` open with its tasks beneath it, scrolled to keep that phase in `maxRows` rows. */
export function planLines(plan: Plan, focus: number, current: number, maxRows: number, width: number): PaneLine[] {
  const rows = Math.max(1, maxRows)
  const count = plan.phases.length
  // a single phase named like the plan: the header shows the name and the count already
  if (count === 1 && plan.phases[0]?.name === plan.title) return taskLines(plan, 0, rows, width)

  const taskWidth = Math.max(1, width - TASK_INDENT)
  const wanted = taskLines(plan, focus, Number.MAX_SAFE_INTEGER, taskWidth).length
  const phaseRoom = Math.max(1, Math.min(count, rows - Math.min(wanted, MIN_TASK_ROWS)))
  const tasks = rows === phaseRoom ? [] : taskLines(plan, focus, rows - phaseRoom, taskWidth)
  const phaseRows = Math.min(count, rows - tasks.length)
  const start = Math.min(count - phaseRows, Math.max(0, focus - Math.floor(phaseRows / 2)))

  return plan.phases.slice(start, start + phaseRows).flatMap((phase, offset) => {
    const index = start + offset
    const line = phaseLine(phase, index, focus, current, width)

    return index === focus ? [line, ...tasks.map(t => ({ ...t, text: `${' '.repeat(TASK_INDENT)}${t.text}` }))] : [line]
  })
}
