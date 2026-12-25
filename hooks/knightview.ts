import type { Item, Knight, LineId } from '../types'
import { ABILITIES } from './abilities'
import { CONTRACT_LEVEL, HALL_LEVEL, LINES, SEALS_TO_CHOOSE, STAGE_LEVELS, levelOf, levelProgress, lineOdds, lineOf, stageOf } from './knight'
import { LENS_ROWS } from './lens'
import type { Card } from './lens'
import { RARITY_NAMES, SCHOOL_NAMES } from './schools'
import { barParts, truncate } from './style'
import type { Segment } from './style'

/** What a press in the knight's tab does. */
export type KnightAct = { kind: 'ability'; id: string } | { kind: 'choose'; line: LineId } | { kind: 'look'; line: LineId } | { kind: 'hall' }
/** A row of the tab: text, a text to press, or the pictures of a line. */
export type KnightRow = { cells: readonly Segment[]; act?: KnightAct } | { gallery: ReadonlyArray<{ figure: string; isSeen: boolean; label: string }> }

export const NAMELESS = 'Hiệp sĩ vô danh'
const NOTHING: KnightRow = { cells: [{ text: ' ', tone: 'dim' }] }
const SEEN = '◆'
const UNSEEN = '◇'
const PERCENT = 100
/** A heading's hint is left out in a pane narrower than this. */
const HINT_CELLS = 44
/** The cells the names of the lines and of the abilities take. */
const NAME_CELLS = 20

export const nameOf = ({ line }: Pick<Knight, 'line'>): string => (line === null ? NAMELESS : lineOf(line).name)
/** `cấp 14, Sử thi`: a knight without a contract has no rarity. */
const rankOf = (knight: Knight): string => `cấp ${levelOf(knight.essence)}${knight.line === null ? '' : `, ${RARITY_NAMES[lineOf(knight.line).rarity]}`}`

function pair(left: string, right: string, width: number, tone: Segment['tone'] = 'muted'): Segment[] {
  const room = Math.max(0, width - right.length - 2)

  return [{ text: `${truncate(left, room).padEnd(room)}  `, tone: 'text', isBold: true }, { text: truncate(right, width), tone }]
}

const heading = (title: string, hint: string, width: number): KnightRow => ({ cells: [{ text: title, tone: 'text', isBold: true }, ...(width < HINT_CELLS ? [] : [{ text: `  ${hint}`, tone: 'dim' as const }])] })

function bar(knight: Knight, width: number): Segment[] {
  const { into, needed } = levelProgress(knight.essence)
  const { filled, rest } = barParts((into / needed) * PERCENT, width)

  return [{ text: filled, tone: 'lamp' }, { text: rest, tone: 'track' }]
}

/** What the next goal is: the contract, the next stage, or the hall. */
function goal(knight: Knight): string {
  const { level, into, needed } = levelProgress(knight.essence)
  const left = `Còn ${needed - into} tinh hoa tới cấp ${level + 1}`
  const next = STAGE_LEVELS.find(l => l > level)
  if (next === undefined) return left

  return `${left}. Cấp ${next}: ${next === CONTRACT_LEVEL ? 'lập khế ước' : 'bậc, năng lực mới'}`
}

/** Below the contract: which line may come, and the lines that can be chosen with seals. */
function contractRows(knight: Knight, width: number): KnightRow[] {
  const odds = [...lineOdds(knight)].sort((a, b) => b.share - a.share)
  const rows = odds.map(({ line, share }): KnightRow => ({ cells: [{ text: truncate(lineOf(line).name, NAME_CELLS).padEnd(NAME_CELLS), tone: 'text' }, { text: truncate(`${Math.round(share * PERCENT)}%  phái ${SCHOOL_NAMES[lineOf(line).school]}, ${RARITY_NAMES[lineOf(line).rarity]}`, width - NAME_CELLS), tone: 'muted' }] }))

  return [NOTHING, heading('Khế ước', knight.chosen === null ? 'tỉ lệ theo cách bạn làm việc' : 'đã chọn bằng ấn', width), ...rows]
}

function abilityRows(knight: Knight, width: number): KnightRow[] {
  if (knight.line === null) return []
  const level = levelOf(knight.essence)
  const rows = ABILITIES[lineOf(knight.line).school].map(({ id, level: from, name, about }): KnightRow => {
    const isOpen = level >= from
    const cells: Segment[] = [
      { text: truncate(isOpen ? `▸ ${name}` : `  ${name}`, NAME_CELLS).padEnd(NAME_CELLS), tone: isOpen ? 'lamp' : 'dim' },
      { text: truncate(isOpen ? about : `mở ở cấp ${from}`, Math.max(1, width - NAME_CELLS)), tone: isOpen ? 'text' : 'dim' },
    ]

    return isOpen ? { cells, act: { kind: 'ability', id } } : { cells }
  })

  return [NOTHING, heading('Năng lực', 'bấm để soạn sẵn prompt', width), ...rows]
}

/** The marks of a line and its seals; its name gives way to them in a narrow pane. */
const MARKS_CELLS = 17
const MIN_NAME = 6

/** The lines: the stages seen, the seals, and whether they can be spent now. */
function collectionRows(knight: Knight, looked: LineId, width: number): KnightRow[] {
  const nameCells = Math.min(NAME_CELLS, Math.max(MIN_NAME, width - MARKS_CELLS))
  const canChoose = knight.line === null && levelOf(knight.essence) < CONTRACT_LEVEL
  const rows = LINES.flatMap(({ id, name }): KnightRow[] => {
    const seals = knight.seals[id] ?? 0
    const marks = STAGE_LEVELS.map((_, i) => (knight.seen.includes(`${id}-${i + 1}`) ? SEEN : UNSEEN)).join(' ')
    const line: KnightRow = { cells: [{ text: truncate(name, nameCells).padEnd(nameCells), tone: id === looked ? 'lamp' : 'text' }, { text: marks, tone: 'muted' }, { text: truncate(`   ấn ${seals}/${SEALS_TO_CHOOSE}`, Math.max(1, width - nameCells - marks.length)), tone: seals >= SEALS_TO_CHOOSE ? 'lamp' : 'dim' }], act: { kind: 'look', line: id } }
    const choose: KnightRow[] = canChoose && knight.chosen !== id && seals >= SEALS_TO_CHOOSE ? [{ cells: [{ text: `  ▸ Dùng ${SEALS_TO_CHOOSE} ấn để chọn dòng này`, tone: 'lamp' }], act: { kind: 'choose', line: id } }] : []

    return [line, ...choose]
  })
  const count = `${knight.seen.length} / ${LINES.length * STAGE_LEVELS.length}`
  const gallery = STAGE_LEVELS.map((level, i) => ({ figure: `${looked}-${i + 1}`, isSeen: knight.seen.includes(`${looked}-${i + 1}`), label: `cấp ${level}` }))

  return [NOTHING, { cells: pair('Sưu tầm', count, width) }, ...rows, { gallery }]
}

function hallRows(knight: Knight, width: number): KnightRow[] {
  const isReady = levelOf(knight.essence) >= HALL_LEVEL
  const past = knight.hall.length === 0 ? [] : [{ cells: [{ text: truncate(`Sảnh danh vọng: ${knight.hall.map(h => lineOf(h.line).name).join(', ')}`, width), tone: 'muted' as const }] }]
  const send: KnightRow[] = isReady ? [{ cells: [{ text: truncate('▸ Đưa vào sảnh danh vọng, bắt đầu hiệp sĩ mới', width), tone: 'lamp' }], act: { kind: 'hall' } }] : []

  return past.length + send.length === 0 ? [] : [NOTHING, ...past, ...send]
}

/** The rows of the knight's tab. `looked` = the line whose pictures show; the knight's own when none was pressed. */
export function knightRows(knight: Knight | null, problem: string, looked: LineId | '', width: number): KnightRow[] {
  const warning: KnightRow[] = problem === '' ? [] : [{ cells: [{ text: truncate(problem, width), tone: 'warn' }] }]
  if (knight === null) return [...warning, { cells: [{ text: 'Chưa đọc được hiệp sĩ.', tone: 'dim' }] }]
  const { ash, judge, warden } = knight.schools
  const shown = looked === '' ? (knight.line ?? LINES[0]?.id ?? 'dragon') : looked

  return [
    ...warning,
    { cells: pair(nameOf(knight), rankOf(knight), width) },
    { cells: bar(knight, width) },
    { cells: [{ text: truncate(goal(knight), width), tone: 'muted' }] },
    { cells: [{ text: truncate(`${SCHOOL_NAMES.ash} ${ash}, ${SCHOOL_NAMES.judge} ${judge}, ${SCHOOL_NAMES.warden} ${warden}`, width), tone: 'dim' }] },
    ...(knight.line === null ? contractRows(knight, width) : abilityRows(knight, width)),
    ...collectionRows(knight, shown, width),
    ...hallRows(knight, width),
    NOTHING,
    { cells: [{ text: truncate('Tinh hoa: prompt 1, sửa tệp 1, task 2, test qua 3,', width), tone: 'dim' }] },
    { cells: [{ text: truncate('subagent xong 3, commit 5, merge 15', width), tone: 'dim' }] },
  ]
}

/** The card shown while the pointer is on the knight in the painting. */
export function knightCard(knight: Knight | null, width: number): Card | undefined {
  if (knight === null) return undefined
  const blank: Segment[] = [{ text: ' ', tone: 'dim' }]
  const abilities = knight.line === null ? [] : ABILITIES[lineOf(knight.line).school].filter(a => levelOf(knight.essence) >= a.level).map(a => a.name)
  const rows: Segment[][] = [
    pair(nameOf(knight), rankOf(knight), width),
    bar(knight, width),
    [{ text: truncate(goal(knight), width), tone: 'muted' }],
    abilities.length === 0 ? blank : [{ text: truncate(`Năng lực: ${abilities.join(', ')}`, width), tone: 'text' }],
    [{ text: truncate('Bấm để mở tab Hiệp sĩ', width), tone: 'dim' }],
  ]

  return rows.slice(0, LENS_ROWS)
}

/** The knight in few words, for the row under the painting when nothing else needs it. */
export function knightLine(knight: Knight): string {
  const stage = stageOf(levelOf(knight.essence))

  return `${nameOf(knight)}${stage === 0 ? '' : ` bậc ${stage}`}, cấp ${levelOf(knight.essence)}`
}

/** The prompt of an ability the knight has; undefined for one it has not. */
export function abilityPrompt(knight: Knight, id: string, items: readonly Item[]): string | undefined {
  if (knight.line === null) return undefined
  const found = ABILITIES[lineOf(knight.line).school].find(a => a.id === id && levelOf(knight.essence) >= a.level)

  return found?.prompt(items)
}
