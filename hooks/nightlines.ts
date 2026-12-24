import type { NightCost, NightItem, NightQueue, NightRun, NightState } from '../types'
import { resetText } from './gauges'
import { isFinished } from './nightqueue'
import { GAP, truncate } from './style'
import type { Segment, Tone } from './style'

const TITLE = 'Ca đêm'
const MARKS: Readonly<Record<NightState, string>> = { waiting: '○', sending: '●', running: '●', done: '✓', left: '✗', stopped: '✗', unsent: '✗' }
const TONES: Readonly<Record<NightState, Tone>> = { waiting: 'muted', sending: 'lamp', running: 'lamp', done: 'text', left: 'lamp', stopped: 'lamp', unsent: 'lamp' }
/** Cells an item's text keeps beside its note. */
const MIN_TEXT = 12
/** The mark and the space after it. */
const MARK_CELLS = 2
/** The blank cell on each side of a button's name, where there is room. */
const PADDED = 2

export type NightAct = 'start' | 'late' | 'stop'
export type NightButton = { act: NightAct; label: string }
export type NightLine = { cells: Segment[]; buttons?: undefined } | { buttons: NightButton[]; cells?: undefined }

const oneLine = (text: string): string => text.replace(/\s+/g, ' ')

/** What the shift does now, after its count. */
function stateText({ phase, block, until, itemId }: NightRun, now: number): string {
  if (itemId !== '') return 'đang chạy'
  const left = until === 0 ? undefined : resetText(new Date(until).toISOString(), now)
  if (phase === 'reset') return left === undefined ? block : `chờ reset ${left}`
  if (phase === 'late') return left === undefined ? block || 'chờ gần giờ reset' : `chờ gần giờ reset (${left})`

  return block === '' ? 'sắp chạy' : `chờ: ${block}`
}

function titleLine(queue: NightQueue, run: NightRun, now: number, width: number): NightLine {
  const { items, end } = queue
  const isRunning = run.phase !== ''
  const done = items.filter(i => i.state === 'done').length
  const begun = items.filter(i => isFinished(i)).length + (run.itemId === '' ? 0 : 1)
  const ended = end === null ? `${items.length} việc chờ` : `${done} / ${items.length} xong${end.why === '' ? '' : `, dừng: ${end.why}`}`
  const text = isRunning ? `${begun} / ${items.length}, ${stateText(run, now)}` : ended

  return { cells: [{ text: TITLE, tone: 'text', isBold: true }, { text: `${' '.repeat(GAP)}${truncate(text, Math.max(1, width - TITLE.length - GAP))}`, tone: isRunning ? 'lamp' : 'muted' }] }
}

function itemLine({ state, text, note }: NightItem, width: number): NightLine {
  const room = Math.max(1, width - MARK_CELLS)
  const wanted = note === '' ? '' : `${' '.repeat(GAP)}${note}`
  const said = truncate(oneLine(text), Math.max(MIN_TEXT, room - wanted.length))
  const left = Math.max(0, room - said.length)

  return { cells: [{ text: `${MARKS[state]} `, tone: TONES[state] }, { text: truncate(said, room), tone: state === 'waiting' ? 'muted' : 'text' }, ...(wanted === '' || left <= GAP ? [] : [{ text: truncate(wanted, left), tone: TONES[state] }])] }
}

const plus = (points: number): string => `+${Math.round(points)}`
/** What the shift used; the dollars are the session's own estimate, the points those of the whole account. */
export const costText = ({ usd, five, seven }: NightCost): string => `Ước tính $${usd.toFixed(2)}, 5 giờ ${plus(five)}%, 7 ngày ${plus(seven)}%`

/** The buttons that fit: with a blank cell on each side of the names, without, or the first alone. */
export function nightButtons(queue: NightQueue, run: NightRun, width: number): NightButton[] {
  if (run.phase !== '') return [{ act: 'stop', label: 'Dừng' }]
  if (!queue.items.some(i => i.state === 'waiting')) return []
  const both: NightButton[] = [{ act: 'start', label: 'Bắt đầu' }, { act: 'late', label: 'Khi sắp reset' }]

  return cellsOf(both, 0) <= width ? both : both.slice(0, 1)
}

const cellsOf = (buttons: readonly NightButton[], padding: number): number => buttons.reduce((sum, b) => sum + b.label.length + padding + GAP, -GAP)
export const isPadded = (buttons: readonly NightButton[], width: number): boolean => cellsOf(buttons, PADDED) <= width

/** The items in `rows` rows, from the one before the first that is not finished, and how many there are besides. */
function itemLines(items: readonly NightItem[], rows: number, width: number): NightLine[] {
  if (rows <= 0) return []
  if (items.length <= rows) return items.map(i => itemLine(i, width))
  const shown = rows - 1
  const open = items.findIndex(i => !isFinished(i))
  const from = Math.max(0, Math.min((open < 0 ? items.length : open) - 1, items.length - shown))

  return [...items.slice(from, from + shown).map(i => itemLine(i, width)), { cells: [{ text: truncate(`và ${items.length - shown} việc khác`, width), tone: 'dim' }] }]
}

/** The shift in at most `rows` rows: title, buttons, cost, then as many items as fit. Nothing while the queue is empty and no card is unread. */
export function nightLines(queue: NightQueue, run: NightRun, now: number, width: number, rows: number): NightLine[] {
  if (rows <= 0 || (queue.items.length === 0 && queue.end === null)) return []
  const buttons = nightButtons(queue, run, width)
  const foot: NightLine[] = buttons.length === 0 || rows < 2 ? [] : [{ buttons }]
  const cost = queue.end?.cost ?? null
  const spent: NightLine[] = cost === null || rows < 2 + foot.length ? [] : [{ cells: [{ text: truncate(costText(cost), width), tone: 'muted' }] }]

  return [titleLine(queue, run, now, width), ...itemLines(queue.items, rows - 1 - foot.length - spent.length, width), ...spent, ...foot]
}

/** The queue as the command prints it. */
export function nightList(queue: NightQueue, usage: string): string {
  if (queue.items.length === 0) return `Hàng đợi trống. ${usage}`
  const rows = queue.items.map((i, n) => `${n + 1}. ${MARKS[i.state]} ${oneLine(i.text)}${i.note === '' ? '' : ` (${i.note})`}`)
  const end = queue.end === null ? [] : [`Ca vừa rồi${queue.end.why === '' ? ' đã xong' : ` dừng: ${queue.end.why}`}.${queue.end.cost === null ? '' : ` ${costText(queue.end.cost)}.`}`]

  return [...rows, ...end].join('\n')
}
