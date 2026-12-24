import type { Council, CouncilMember, CouncilRole, CouncilSeverity, CouncilVote } from '../types'
import { groupPoints } from './ballot'
import type { PointGroup } from './ballot'
import { truncate } from './style'
import type { PaneLine, Tone } from './style'

export const SEATS: readonly CouncilRole[] = ['breaker', 'minimalist', 'operator']
export const ROLE_NAMES: Readonly<Record<CouncilRole, string>> = { breaker: 'Phá hoại', minimalist: 'Tối giản', operator: 'Vận hành' }
/** One letter a member, spelled out on its vote row right above the points. */
const INITIALS: Readonly<Record<CouncilRole, string>> = { breaker: 'P', minimalist: 'T', operator: 'V' }
const VOTE_TEXT: Readonly<Record<CouncilVote, string>> = { go: 'ổn', fix: 'cần sửa', stop: 'dừng' }
const VOTE_TONE: Readonly<Record<CouncilVote, Tone>> = { go: 'text', fix: 'lamp', stop: 'warn' }
const SEVERITY_TEXT: Readonly<Record<CouncilSeverity, string>> = { high: 'cao', medium: 'vừa', low: 'thấp' }
const LOST_TEXT: Readonly<Record<string, string>> = { timeout: 'quá giờ', failed: 'agent lỗi', stopped: 'bị dừng', unreadable: 'không đọc được', denied: 'không khởi động được', cut: 'bị cắt ngang' }
const POINTS_SHOWN = 8
/** Rows of the plan kept above the council when both do not fit. */
const PLAN_ROWS_KEPT = 4

const line = (text: string, tone: Tone, width: number, act?: string): PaneLine => ({ text: truncate(text, width), tone, isBold: false, ...(act === undefined ? {} : { act }) })

export const settledCount = (council: Council): number => council.members.filter(m => m.state !== 'waiting').length

const isRunning = (council: Council): boolean => settledCount(council) < council.members.length

/** `notes` carries what has no row of its own when rows are few. */
function buttonLine(council: Council | null, width: number, notes: readonly string[]): PaneLine {
  const label = council !== null && isRunning(council) ? `Hội đồng: ${settledCount(council)} / ${council.members.length} phiếu` : `Hội đồng (${SEATS.length} agent)`

  return { ...line([label, ...notes].join(' · '), 'lamp', width, 'start'), isBold: true }
}

function verdict(member: CouncilMember): { text: string; short: string; tone: Tone } {
  if (member.state === 'waiting') return { text: 'đang đọc…', short: '…', tone: 'muted' }
  if (member.state === 'lost' || member.vote === null) return { text: `mất phiếu (${LOST_TEXT[member.why] ?? member.why})`, short: 'mất phiếu', tone: 'dim' }
  const text = VOTE_TEXT[member.vote]

  return { text, short: text, tone: VOTE_TONE[member.vote] }
}

/** All votes in one row, in the colour of the worst; initials when the names do not fit. */
function mergedVotes(council: Council, width: number): PaneLine {
  const votes = council.members.map(m => ({ role: m.role, ...verdict(m) }))
  const named = votes.map(v => `${ROLE_NAMES[v.role]}: ${v.short}`).join(' · ')
  const text = named.length <= width ? named : votes.map(v => `${INITIALS[v.role]} ${v.short}`).join(' · ')
  const tone = (['warn', 'lamp', 'text'] as const).find(t => votes.some(v => v.tone === t)) ?? 'muted'

  return line(text, tone, width)
}

/** A row a member, or all in one row when there are not enough. */
function voteLines(council: Council, room: number, width: number): PaneLine[] {
  if (room <= 0) return []
  if (room < council.members.length) return [mergedVotes(council, width)]

  return council.members.map(m => line(`${INITIALS[m.role]} ${ROLE_NAMES[m.role]}: ${verdict(m).text}`, verdict(m).tone, width))
}

function pointLine(group: PointGroup, index: number, width: number): PaneLine {
  const who = group.said.map(s => INITIALS[s.role]).join('')
  const folded = group.said.length > 1 ? ` (+${group.said.length - 1})` : ''
  const where = group.place === '' ? '' : ` (${group.place})`
  const tone: Tone = group.severity === 'low' ? 'muted' : 'text'

  return line(`${who}${folded} ${SEVERITY_TEXT[group.severity]} · ${group.text}${where}`, tone, width, `point:${index}`)
}

function pointLines(council: Council, groups: readonly PointGroup[], room: number, width: number): PaneLine[] {
  if (room <= 0) return []
  if (groups.length === 0) {
    const isSilent = !isRunning(council) && council.members.some(m => m.state === 'voted')

    return isSilent ? [line('Không ai nêu ý nào.', 'dim', width)] : []
  }
  const isCut = groups.length > Math.min(room, POINTS_SHOWN)
  const count = isCut ? Math.min(room - 1, POINTS_SHOWN) : groups.length
  if (count === 0) return [line(`${groups.length} ý được nêu`, 'text', width)]
  const shown = groups.slice(0, count).map((g, i) => pointLine(g, i, width))

  return isCut ? [...shown, line(`và ${groups.length - count} ý khác`, 'dim', width)] : shown
}

/** The council in at most `rows` rows: the button always, then the votes, then the points; the votes share a row before the points go without. `isOtherPlan` names the plan it read. */
export function councilLines(council: Council | null, isOtherPlan: boolean, rows: number, width: number): PaneLine[] {
  if (council === null) return [buttonLine(null, width, [])]
  const groups = groupPoints(council.members)
  const name = council.path.split('/').at(-1) ?? ''
  const hasNameRow = isOtherPlan && rows > SEATS.length + 3
  const room = rows - (hasNameRow ? 2 : 1)
  // a point and the count of the rest
  const pointsKept = Math.min(2, groups.length)
  const votes = voteLines(council, room >= SEATS.length + pointsKept ? room : Math.min(room, 1), width)
  const points = pointLines(council, groups, room - votes.length, width)
  const notes = [...(isOtherPlan && !hasNameRow ? [name] : []), ...(groups.length > 0 && points.length === 0 ? [`${groups.length} ý`] : [])]

  return [buttonLine(council, width, notes), ...(hasNameRow ? [line(`Về ${name}`, 'dim', width)] : []), ...votes, ...points]
}

/** A view's rows with the council under them: the plan keeps its first rows, the button is never pushed out. */
export function withCouncil(draw: (rows: number) => PaneLine[], council: Council | null, isOtherPlan: boolean, width: number) {
  return (rows: number): PaneLine[] => {
    const plan = draw(Number.MAX_SAFE_INTEGER).length
    const wanted = councilLines(council, isOtherPlan, Number.MAX_SAFE_INTEGER, width).length
    const kept = Math.max(Math.min(plan, PLAN_ROWS_KEPT), rows - wanted)
    const planRows = Math.max(0, Math.min(plan, kept, rows - 1))

    return [...(planRows === 0 ? [] : draw(planRows)), ...councilLines(council, isOtherPlan, rows - planRows, width)]
  }
}

/** What a press on a point puts in the prompt box. It starts with fixed words, so the member's text can never be read as a command. */
export function pointPrompt(path: string, group: PointGroup): string {
  const said = group.said.map(s => `${ROLE_NAMES[s.role]} (mức ${SEVERITY_TEXT[s.severity]}${s.place === '' ? '' : `, tại ${s.place}`}): "${s.text}"`).join('; ')

  return `Hội đồng xét kế hoạch ${path} có ý kiến. ${said}. Kiểm tra lại với code thật, cho biết ý này có đúng không và nên sửa kế hoạch thế nào.`
}
