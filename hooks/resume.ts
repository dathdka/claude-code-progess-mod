import type { Resume, SessionRow } from '../types'
import { formatDuration } from './progress'
import { TEXT_MAX } from './share'
import { truncate } from './style'

export const NARROW = 60
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g
const SENTENCE_END = /^(.*?[.!?。])(\s|$)/
const PREFIX = '◆ chờ bạn: '
const SEPARATOR = ' · '
const KIND = { permission: 'quyền', answer: 'trả lời' } as const

export function firstLine(text: string): string {
  const line = text.split('\n').map(l => l.replace(CONTROL, ' ').trim()).find(l => l !== '') ?? ''

  return truncate(line, TEXT_MAX)
}

/** Whether the answer ends by asking the person something: its last non-empty line ends with a question mark. */
export function endsWithQuestion(text: string): boolean {
  const last = text.split('\n').map(l => l.trim()).filter(l => l !== '').at(-1) ?? ''

  return last.endsWith('?') || last.endsWith('？')
}

export function firstSentence(text: string): string {
  const line = firstLine(text)
  const match = SENTENCE_END.exec(line)

  return match?.[1] ?? line
}

function item(row: SessionRow, now: number): string {
  const name = row.account === '' ? row.name : `${row.account}·${row.name}`
  const kind = row.waitKind === 'permission' ? KIND.permission : KIND.answer
  const age = row.waitSince > 0 || row.waitSince < 0 ? `, ${formatDuration(now - row.waitSince)}` : ''

  return `${name} (${kind}${age})`
}

/** The other sessions that wait for the person, longest first, cut to one line with `+N` for the rest. */
export function waitingLine(rows: readonly SessionRow[], now: number, width: number): string {
  const waiting = rows.filter(r => r.state === 'waiting').sort((a, b) => a.waitSince - b.waitSince)
  if (waiting.length === 0) return ''
  let line = PREFIX
  for (const [i, row] of waiting.entries()) {
    const rest = waiting.length - i - 1
    const piece = `${i === 0 ? '' : SEPARATOR}${item(row, now)}`
    const tail = rest > 0 ? ` +${rest}` : ''
    if (i > 0 && (line + piece + tail).length > width) return truncate(`${line} +${waiting.length - i}`, width)
    line += piece
  }

  return truncate(line, width)
}

/** This session's resume card: shown once it has been idle `afterMs` since its last turn; one line below `NARROW` columns. */
export function cardLines(r: Resume, now: number, width: number, afterMs: number): string[] {
  if (r.lastTurnAt === 0 || r.lastPrompt === '' || now - r.lastTurnAt < afterMs) return []
  const lines = [`↩ Bạn hỏi: "${r.lastPrompt}" · ${formatDuration(now - r.lastTurnAt)} trước`]
  if (r.reply !== '') lines.push(`  Claude: "${r.reply}"`)
  if (r.next !== '') lines.push(`  Tiếp theo: ${r.next}`)

  return (width < NARROW ? lines.slice(0, 1) : lines).map(l => truncate(l, width))
}
