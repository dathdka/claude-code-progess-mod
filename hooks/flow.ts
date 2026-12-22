import type { Board, FlowGroup, FlowNews, FlowStep, FlowTask } from '../types'
import { formatDuration } from './progress'
import { GAP, ruleBetween, truncate } from './style'
import type { Segment, Tone } from './style'

export const BOARD_VERSION = 1
const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
const MAX_TASKS = 60
const MAX_TITLE = 90
const MAX_PROMPT = 400
const SAFE_KEY = /^[A-Za-z0-9_][\w./-]{0,99}$/
const WEB_LINK = /^https:\/\/\S{1,300}$/
const GROUPS: ReadonlyArray<{ id: FlowGroup; title: string }> = [
  { id: 'you', title: 'Cần bạn' },
  { id: 'other', title: 'Chờ người khác' },
  { id: 'work', title: 'Đang làm' },
  { id: 'done', title: 'Vừa xong' },
  { id: 'landed', title: 'Đã vào master' },
]
/** What the row of the landed tasks is pressed as; no task has such a key. */
export const LANDED = '@landed'
const STEP_COUNT = 5
const STEP_CELL = '━━'
const INDENT = '  '
/** The column of what is known of a step, in an open task. */
const DETAIL_AT = 16
/** Below this many cells the steps' track gives its room to the text. */
const MIN_TRACK_WIDTH = 40
const MARKS: Readonly<Record<FlowStep['state'], string>> = { done: '✓', now: '●', todo: '○', skipped: '–' }
const STEP_TONES: Readonly<Record<FlowStep['state'], Tone>> = { done: 'muted', now: 'lamp', todo: 'dim', skipped: 'dim' }

/** What a press does: fills the prompt box, copies the links, marks the task done or takes that back. */
export type FlowAct = 'fill' | 'copy' | 'done' | 'undo'
/** One row; `press` is the task a press on it opens, `buttons` stand in a row of their own. */
export type FlowLine = { cells: Segment[]; press?: string; buttons?: ReadonlyArray<{ act: FlowAct; key: string; label: string }> }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0)
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
/** Titles were written by other people: a newline or an escape in one must not reach the pane or the prompt box. */
const plain = (value: unknown, max = MAX_TITLE): string => (typeof value === 'string' ? truncate(value.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim(), max) : '')
const texts = (value: unknown): string[] => listOf(value).flatMap(v => (typeof v === 'string' ? [plain(v)] : []))

function parseStep(value: unknown): FlowStep[] {
  if (!isRecord(value) || typeof value.state !== 'string' || !(value.state in MARKS)) return []

  return [{ name: plain(value.name), state: value.state as FlowStep['state'], text: plain(value.text), when: plain(value.when) }]
}

function parseTask(value: unknown): FlowTask[] {
  if (!isRecord(value) || typeof value.key !== 'string' || !SAFE_KEY.test(value.key)) return []
  const group = GROUPS.find(g => g.id === value.group)?.id ?? 'work'

  return [{
    key: value.key,
    name: plain(value.name) || value.key,
    title: plain(value.title) || value.key,
    tag: plain(value.issue),
    step: Math.min(STEP_COUNT, Math.floor(count(value.step))),
    group,
    since: count(value.since),
    status: plain(value.status),
    isStuck: value.isStuck === true,
    trail: listOf(value.trail).flatMap(parseStep),
    notes: texts(value.notes),
    links: listOf(value.links).filter((l): l is string => typeof l === 'string' && WEB_LINK.test(l)),
    prompt: plain(value.prompt, MAX_PROMPT),
    branches: texts(value.branches),
  }]
}

const parseNews = (value: unknown): FlowNews[] => (isRecord(value) ? [{ title: plain(value.title), text: plain(value.text), when: plain(value.when) }] : [])

/** What the board script printed; undefined for anything that is no board of this version. */
export function parseBoard(stdout: string): Board | undefined {
  let value: unknown
  try {
    value = JSON.parse(stdout)
  } catch {
    return undefined
  }
  if (!isRecord(value) || value.v !== BOARD_VERSION || !Array.isArray(value.tasks)) return undefined
  const counts = isRecord(value.counts) ? value.counts : {}
  const news = isRecord(value.news) ? value.news : {}

  return {
    at: count(value.at),
    problem: plain(value.problem),
    tasks: value.tasks.slice(0, MAX_TASKS).flatMap(parseTask),
    todo: count(counts.todo),
    done: count(counts.done),
    newsSince: plain(news.since),
    news: listOf(news.items).flatMap(parseNews),
  }
}

/** Minutes, then whole hours, then whole days. */
function ageText(ms: number): string {
  if (ms < HOUR_MS) return formatDuration(ms)

  return ms < DAY_MS ? `${Math.floor(ms / HOUR_MS)} giờ` : `${Math.floor(ms / DAY_MS)} ngày`
}

const BLANK: FlowLine = { cells: [{ text: '', tone: 'dim' }] }
const plainLine = (text: string, tone: Tone, width: number): FlowLine => ({ cells: [{ text: truncate(text, width), tone }] })

function heading(title: string, right: string, isLit: boolean, width: number): FlowLine {
  return { cells: [{ text: `${title} `, tone: 'text', isBold: true }, { text: ruleBetween(title, right, width), tone: 'track' }, { text: ` ${right}`, tone: isLit ? 'lamp' : 'muted' }] }
}

/** `left` cut to leave `right` whole at the edge. */
function spread(left: Segment, right: Segment, width: number): Segment[] {
  if (right.text === '') return [{ ...left, text: truncate(left.text, width) }]
  const room = Math.max(0, width - right.text.length - GAP)

  return [{ ...left, text: `${truncate(left.text, room).padEnd(room)}${' '.repeat(GAP)}` }, right]
}

/** The five steps as dashes, the one the task is at lit, and what it waits for. */
function trackLine(task: FlowTask, tone: Tone, width: number): Segment[] {
  if (width < MIN_TRACK_WIDTH) return [{ text: truncate(`${INDENT}${task.status}`, width), tone: 'muted' }]
  const steps = Array.from({ length: STEP_COUNT }, (_, i): Segment => ({ text: i === 0 ? STEP_CELL : ` ${STEP_CELL}`, tone: i + 1 === task.step ? tone : i + 1 < task.step ? 'muted' : 'track' }))
  const taken = steps.reduce((sum, s) => sum + s.text.length, GAP)

  return [...steps, { text: `${' '.repeat(GAP)}${truncate(task.status, width - taken)}`, tone: 'muted' }]
}

function headLine(task: FlowTask, now: number, width: number): FlowLine {
  const tone: Tone = task.group === 'you' ? 'lamp' : task.group === 'done' ? 'dim' : 'text'
  const age = task.since === 0 ? task.tag : ageText(Math.max(0, now - task.since))

  return { cells: spread({ text: task.title, tone, isBold: task.group === 'you' }, { text: age, tone: task.isStuck ? 'warn' : 'muted' }, width), press: task.key }
}

function buttonsOf(task: FlowTask): FlowLine {
  const act = (id: FlowAct, label: string) => ({ act: id, key: task.key, label })
  if (task.group === 'done') return { cells: [], buttons: [act('undo', 'Hoàn tác')] }

  return { cells: [], buttons: [...(task.prompt === '' ? [] : [act('fill', 'Điền bước kế')]), ...(task.links.length === 0 ? [] : [act('copy', 'Copy link MR')]), act('done', 'Đã xong')] }
}

/** Every step of an open task with what is known of it, what looks off, and the buttons. */
function detailLines(task: FlowTask, width: number): FlowLine[] {
  const steps = task.trail.map((s): FlowLine => {
    const name = `${INDENT}${MARKS[s.state]} ${s.name}`
    const isNow = s.state === 'now'

    return { cells: spread({ text: s.text === '' ? name : `${name.padEnd(DETAIL_AT)}${s.text}`, tone: STEP_TONES[s.state], isBold: isNow }, { text: s.when, tone: 'dim' }, width) }
  })

  return [...(steps.length === 0 ? [plainLine(`${INDENT}${task.status}`, 'muted', width)] : steps), ...task.notes.map(n => plainLine(`${INDENT}${n}`, 'warn', width)), buttonsOf(task)]
}

function taskLines(task: FlowTask, isOpen: boolean, now: number, width: number): FlowLine[] {
  const tone: Tone = task.group === 'you' ? 'lamp' : 'text'
  const track: FlowLine = { cells: trackLine(task, tone, width), press: task.key }

  return isOpen ? [headLine(task, now, width), ...detailLines(task, width)] : [headLine(task, now, width), track]
}

/** The tasks whose code has landed: one row to press, and one per task under it once it is unfolded. */
function landedLines(tasks: readonly FlowTask[], title: string, openKey: string, now: number, width: number): { lines: FlowLine[]; focus: FlowLine | undefined } {
  const isUnfolded = openKey === LANDED || tasks.some(t => t.key === openKey)
  const top: FlowLine = { ...heading(title, `${tasks.length} ${isUnfolded ? '▾' : '▸'}`, false, width), press: LANDED }
  if (!isUnfolded) return { lines: [top], focus: undefined }
  const blocks = tasks.map(t => ({ key: t.key, lines: t.key === openKey ? taskLines(t, true, now, width) : [headLine(t, now, width)] }))

  return { lines: [top, ...blocks.flatMap(b => b.lines)], focus: blocks.find(b => b.key === openKey)?.lines[0] ?? top }
}

/** The rows that fit: without the blank ones when all do not fit, then a window from `focus` on that says where more is out of view. */
function fit(lines: readonly FlowLine[], focus: FlowLine | undefined, rows: number): FlowLine[] {
  if (lines.length <= rows) return [...lines]
  const tight = lines.filter(l => l !== BLANK)
  if (tight.length <= rows) return tight
  const hidden = (arrow: string): FlowLine => ({ cells: [{ text: `${INDENT}${arrow} còn nữa`, tone: 'dim' }] })
  if (rows < 3) return tight.slice(0, Math.max(0, rows))
  const at = focus === undefined ? 0 : Math.max(0, tight.indexOf(focus))
  if (at < rows - 1 && focus === undefined) return [...tight.slice(0, rows - 1), hidden('↓')]
  const start = Math.min(at, tight.length - rows + 1)
  // one row above the window costs the row that would count it
  if (start <= 1) return [...tight.slice(0, rows - 1), hidden('↓')]
  if (start + rows - 1 >= tight.length) return [hidden('↑'), ...tight.slice(start)]

  return [hidden('↑'), ...tight.slice(start, start + rows - 2), hidden('↓')]
}

/** The board: the tasks under whose turn it is, the one pressed with all its steps, and the counts of those not shown. */
export function flowLines(board: Board | null, openKey: string, now: number, width: number, rows: number): FlowLine[] {
  if (board === null || board.at === 0) return [plainLine(board?.problem || 'Đang đọc branch và MR…', 'dim', width)].slice(0, rows)
  let focus: FlowLine | undefined
  const groups = GROUPS.flatMap(({ id, title }) => {
    const members = board.tasks.filter(t => t.group === id)
    if (members.length === 0) return []
    if (id === 'landed') {
      const landed = landedLines(members, title, openKey, now, width)
      focus = landed.focus ?? focus

      return [...landed.lines, BLANK]
    }
    const blocks = members.flatMap(t => {
      const lines = taskLines(t, t.key === openKey, now, width)
      if (t.key === openKey) focus = lines[0]

      return [...lines, BLANK]
    })

    return [heading(title, String(members.length), id === 'you', width), ...blocks]
  })
  const tail = spread({ text: board.todo > 0 ? `Chưa bắt đầu ${board.todo}` : '', tone: 'dim' }, { text: board.done > 0 ? `Xong 14 ngày qua ${board.done}` : '', tone: 'dim' }, width)
  const counts: FlowLine[] = board.todo + board.done > 0 ? [{ cells: tail }] : []

  return fit([...(groups.length === 0 ? [plainLine('Không có việc nào đang mở.', 'text', width), BLANK] : groups), ...counts], focus, rows)
}

/** What is open after a press on `pressed` while `open` is: the same one closes, a landed task back to its unfolded group, whose row folds it. */
export function nextOpen(board: Board | null, open: string, pressed: string): string {
  const isLanded = (key: string): boolean => board?.tasks.some(t => t.key === key && t.group === 'landed') ?? false
  if (pressed === LANDED) return open === LANDED || isLanded(open) ? '' : LANDED
  if (open !== pressed) return pressed

  return isLanded(pressed) ? LANDED : ''
}

/** Beside the tabs: how many tasks are open and how old the reading is; a source that failed says so instead. */
export function flowNote(board: Board | null, now: number): { text: string; isWarning: boolean } {
  if (board === null || board.at === 0) return { text: '', isWarning: false }
  if (board.problem !== '') return { text: board.problem, isWarning: true }
  const open = board.tasks.filter(t => t.group !== 'done' && t.group !== 'landed').length

  return { text: `${open} việc, cập nhật ${formatDuration(Math.max(0, now - board.at))} trước`, isWarning: false }
}

/** What a session without tasks opens with: what changed since the last working day, and what does not move. Empty without either. */
export function openingLines(board: Board | null, now: number, width: number, rows: number): FlowLine[] {
  if (board === null) return []
  const stuck = board.tasks.filter(t => t.isStuck)
  const news = board.news.flatMap((n): FlowLine[] => [{ cells: spread({ text: n.title, tone: 'text' }, { text: n.when, tone: 'dim' }, width) }, plainLine(`${INDENT}${n.text}`, 'muted', width)])
  const held = stuck.flatMap((t): FlowLine[] => [headLine({ ...t, group: 'work' }, now, width), { ...plainLine(`${INDENT}${t.status}`, 'muted', width), press: t.key }])
  const newsPart = news.length === 0 ? [] : [heading('Tin mới', String(board.news.length), true, width), ...news]
  const heldPart = held.length === 0 ? [] : [heading('Đang kẹt', String(stuck.length), false, width), ...held]
  const gap = newsPart.length > 0 && heldPart.length > 0 ? [BLANK] : []
  // what is stuck keeps up to half of a short pane, so a day with much news does not push it out of view
  const heldRows = Math.min(heldPart.length, Math.max(Math.floor(rows / 2), rows - newsPart.length - gap.length))

  return [...fit(newsPart, undefined, rows - heldRows - gap.length), ...gap, ...fit(heldPart, undefined, heldRows)].slice(0, rows)
}

/**
 * The name the session should take: that of the task whose branch it edits, the repository edited last first. Undefined keeps
 * the name: one the user gave, or one the mod gave for a task the session still works on.
 */
export function taskName(board: Board | null, branches: readonly string[], own: { name: string; isUserNamed: boolean; last: string }): string | undefined {
  if (board === null || (own.isUserNamed && own.name !== own.last)) return undefined
  const names = branches.flatMap(b => board.tasks.find(t => t.branches.includes(b))?.name ?? [])

  return names.length === 0 || names.includes(own.name) ? undefined : names[0]
}
