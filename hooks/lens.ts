import type { Board, FlowStep, FlowTask, SessionRow } from '../types'
import { ageText } from './flow'
import { barParts, truncate } from './style'
import type { Segment, Tone } from './style'
import { houseId } from './village'
import type { House } from './village'
import { towerId } from './towers'

/** The rows of the card that tells of what the pointer is on. It lies over the advice, so nothing under it moves. */
export const LENS_ROWS = 5
export type Card = ReadonlyArray<readonly Segment[]>

const GAP = 2
const BAR_CELLS = 24
const MARKS: Readonly<Record<FlowStep['state'], string>> = { done: '✓', now: '●', todo: '○', skipped: '–' }
const STEP_TONES: Readonly<Record<FlowStep['state'], Tone>> = { done: 'muted', now: 'lamp', todo: 'dim', skipped: 'dim' }
const STATES: Readonly<Record<SessionRow['state'], { text: string; tone: Tone }>> = {
  waiting: { text: 'Chờ bạn', tone: 'lamp' },
  busy: { text: 'Đang chạy', tone: 'text' },
  other: { text: 'Đang nghỉ', tone: 'dim' },
}
/** The project and number of a merge or pull request's address. */
const REQUEST = /([^/]+)(?:\/-)?\/(?:merge_requests|pull)\/(\d+)/
const BLANK: readonly Segment[] = [{ text: ' ', tone: 'dim' }]

const line = (text: string, tone: Tone, width: number): Segment[] => (text === '' ? [...BLANK] : [{ text: truncate(text, width), tone }])

/** `left` cut to leave `right` whole at the edge. */
function head(left: string, right: Segment, width: number): Segment[] {
  const room = Math.max(0, width - right.text.length - GAP)

  return [{ text: `${truncate(left, room).padEnd(room)}${' '.repeat(GAP)}`, tone: 'text', isBold: true }, right]
}

const filled = (lines: ReadonlyArray<readonly Segment[]>): Card => [...lines, ...Array.from({ length: LENS_ROWS }, () => BLANK)].slice(0, LENS_ROWS)
const ago = (since: number, now: number): string => (since > 0 ? ageText(Math.max(0, now - since)) : '')

function requestsText(links: readonly string[]): string {
  const names = links.flatMap(l => {
    const found = REQUEST.exec(l)

    return found === null ? [] : [`${found[1]} !${found[2]}`]
  })

  return names.length === 0 ? '' : `MR: ${names.join(', ')}`
}

/** The steps by name, as many as fit whole. */
function stepsLine(trail: readonly FlowStep[], width: number): Segment[] {
  const steps = trail.map(s => ({ text: `${MARKS[s.state]} ${s.name}${' '.repeat(GAP)}`, tone: STEP_TONES[s.state], isBold: s.state === 'now' }))
  const fitting = steps.filter((_, i) => steps.slice(0, i + 1).reduce((sum, s) => sum + s.text.length, -GAP) <= width)

  return fitting.length === 0 ? [...BLANK] : fitting
}

/** A task: its steps, where it stands, its requests, and what comes next. */
export function taskCard(task: FlowTask, now: number, width: number): Card {
  const at = task.trail.find(s => s.state === 'now')
  const known = at === undefined || at.text === '' || task.status.includes(at.text) ? task.status : `${task.status}, ${at.text}`
  const note = task.notes[0] ?? ''

  return filled([
    head(task.title, { text: ago(task.since, now), tone: task.isStuck ? 'warn' : 'muted' }, width),
    stepsLine(task.trail, width),
    line(known, 'text', width),
    note === '' ? line(requestsText(task.links), 'muted', width) : line(note, 'warn', width),
    line(task.prompt === '' ? '' : `Bước kế: ${task.prompt}`, 'muted', width),
  ])
}

/** Another session: whether and for what it waits, what it does, how far it is. */
export function sessionCard(row: SessionRow, now: number, width: number, hint = ''): Card {
  const { text, tone } = STATES[row.state]
  const age = ago(row.state === 'waiting' ? row.waitSince : row.statusSince, now)
  const isCounted = row.hasProgress && row.total > 0
  const bar = barParts(isCounted ? (row.done / row.total) * 100 : 0, BAR_CELLS)
  const progress: Segment[] = isCounted ? [{ text: bar.filled, tone: 'lamp' }, { text: bar.rest, tone: 'track' }, { text: `  ${row.done} / ${row.total} việc`, tone: 'muted' }] : line('Phiên này không ghi danh sách việc.', 'dim', width)
  const about = [row.account === '' ? '' : `Tài khoản ${row.account}`, row.startedAt > 0 ? `mở từ ${ago(row.startedAt, now)} trước` : ''].filter(t => t !== '').join(', ')

  return filled([
    head(row.name, { text: `${text}${age === '' ? '' : ` ${age}`}`, tone }, width),
    line((row.waitFor ?? '') === '' ? (row.current === '' ? '' : `Đang làm: ${row.current}`) : row.waitFor, row.state === 'waiting' ? 'text' : 'muted', width),
    progress,
    line(about, 'dim', width),
    line(hint, 'muted', width),
  ])
}

/** A house: the newest task it stands for, and the others under its roof. */
export function houseCard({ built, also, number }: House, now: number, width: number): Card {
  const age = ago(built.at, now)

  return filled([
    head(built.title, { text: `Nhà số ${number}`, tone: 'lamp' }, width),
    line(age === '' ? 'Đã lên master tháng này' : `Lên master ${age} trước`, 'text', width),
    line(built.link === '' ? 'Không có link MR' : requestsText([built.link]), 'muted', width),
    line(also.length === 0 ? '' : `Cùng nhà: ${also.map(b => b.title).join(', ')}`, 'dim', width),
    line(built.link === '' ? '' : 'Bấm để mở việc, hoặc copy link MR', 'muted', width),
  ])
}

/** The card of what the pointer is on in the painting; undefined when it is on nothing, or on what is gone. */
export function pictureCard(id: string, rows: readonly SessionRow[], houses: readonly House[], now: number, width: number): Card | undefined {
  const row = rows.find(r => towerId(r.sessionId) === id)
  if (row !== undefined) return sessionCard(row, now, width, 'Bấm để điền sẵn lệnh nhắn sang phiên này')
  const house = houses.find(h => houseId(h.built.key) === id)

  return house === undefined ? undefined : houseCard(house, now, width)
}

/** The tasks a list of rows names, each once, for their cards. */
export const tasksNamed = (board: Board | null, keys: ReadonlyArray<string | undefined>): FlowTask[] => (board?.tasks ?? []).filter(t => keys.includes(t.key))
