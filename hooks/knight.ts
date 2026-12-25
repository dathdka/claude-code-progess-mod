import type { Deed, Knight, LineId, Rarity, Reveal, School } from '../types'

export type { Deed, Knight, LineId, Rarity, Reveal, School } from '../types'

/** The knight that grows with what the user does: the rules alone. Every draw comes from a seed, so a test can tell what it gives. */
export type Line = { id: LineId; name: string; school: School; rarity: Rarity }
/** One more line is one more row here. Such a version writes `v: 2`: one that does not know the line would write the file without it. */
export const LINES: readonly Line[] = [
  { id: 'dragon', name: 'Long Thương', school: 'ash', rarity: 'rare' },
  { id: 'seraph', name: 'Thiên Sứ Gãy Cánh', school: 'judge', rarity: 'epic' },
  { id: 'tree', name: 'Hóa Thân Cây Vàng', school: 'warden', rarity: 'legendary' },
]
export const lineOf = (id: LineId): Line => LINES.find(l => l.id === id) as Line

/** What a deed gives, and the school it feeds. A dragon gives a seal instead. */
export const DEEDS: Readonly<Record<Exclude<Deed['kind'], 'dragon'>, { essence: number; school: School | null }>> = {
  prompt: { essence: 1, school: null },
  edit: { essence: 1, school: 'ash' },
  task: { essence: 2, school: null },
  agent: { essence: 3, school: 'warden' },
  test: { essence: 3, school: 'judge' },
  commit: { essence: 5, school: 'ash' },
  merge: { essence: 15, school: null },
}

/** Level n to n+1 costs n times this. */
const LEVEL_COST = 16
/** The levels at which a knight changes its picture; the contract comes with the first one. */
export const STAGE_LEVELS = [5, 12, 20, 30] as const
export const CONTRACT_LEVEL = STAGE_LEVELS[0]
export const HALL_LEVEL = STAGE_LEVELS[3]
/** Seals of a line that choose it for the next contract. */
export const SEALS_TO_CHOOSE = 5
const RARITY_WEIGHT: Readonly<Record<Rarity, number>> = { common: 60, rare: 28, epic: 9, legendary: 3 }
/** Ash is fed about four times as much as the others on a typical day. */
const SCHOOL_WEIGHT: Readonly<Record<School, number>> = { ash: 0.25, judge: 1, warden: 1 }
const SCHOOLS = Object.keys(SCHOOL_WEIGHT) as School[]
/** The part of the school odds that every school gets alike. */
const EVEN_SHARE = 0.1

/** The newest entries of each list that a file keeps, and the longest text read as one. */
export const REVEALS_MAX = 20
export const PAID_MAX = 50
export const HALL_MAX = 100
export const FILE_MAX = 65_536
const ESSENCE_MAX = 100_000_000
const ID_MAX = 40

export const newKnight = (now: number): Knight => ({ v: 1, essence: 0, schools: { ash: 0, judge: 0, warden: 0 }, line: null, chosen: null, seals: {}, seen: [], hall: [], reveals: [], paid: [], bornAt: now })

/** The essence at which a level begins. */
export const essenceAt = (level: number): number => (LEVEL_COST / 2) * level * (level - 1)

export function levelOf(essence: number): number {
  const level = Math.max(1, Math.round((1 + Math.sqrt(1 + (8 * essence) / LEVEL_COST)) / 2))

  // the root is rounded: the whole numbers decide at the edge
  return essenceAt(level) > essence ? Math.max(1, level - 1) : level
}

/** How far the knight is in its level, and what the whole level costs. */
export function levelProgress(essence: number): { level: number; into: number; needed: number } {
  const level = levelOf(essence)

  return { level, into: essence - essenceAt(level), needed: LEVEL_COST * level }
}

export const stageOf = (level: number): 0 | 1 | 2 | 3 | 4 => STAGE_LEVELS.filter(l => level >= l).length as 0 | 1 | 2 | 3 | 4

/** The picture of a knight: its line and stage, or the nameless one that stands there before the contract. */
export function figureOf({ essence, line }: Pick<Knight, 'essence' | 'line'>): string {
  const stage = stageOf(levelOf(essence))

  return stage === 0 || line === null ? 'nameless' : slotOf(line, stage)
}

const slotOf = (line: LineId, stage: number): string => `${line}-${stage}`
const total = (numbers: readonly number[]): number => numbers.reduce((sum, n) => sum + n, 0)

export type Odds = { line: LineId; share: number }

/** Lines share by rarity; lines of one rarity share its part evenly. */
function oddsByRarity(lines: readonly Line[]): Odds[] {
  const sum = total([...new Set(lines.map(l => l.rarity))].map(r => RARITY_WEIGHT[r]))

  return lines.map(({ id, rarity }) => ({ line: id, share: RARITY_WEIGHT[rarity] / sum / lines.filter(l => l.rarity === rarity).length }))
}

/** How likely each school is at the contract: by the essence that fed it, with a tenth that is even. */
export function schoolOdds(schools: Knight['schools']): Record<School, number> {
  const sum = total(SCHOOLS.map(s => schools[s] * SCHOOL_WEIGHT[s]))
  const even = 1 / SCHOOLS.length
  const shareOf = (s: School): number => (sum === 0 ? even : (1 - EVEN_SHARE) * ((schools[s] * SCHOOL_WEIGHT[s]) / sum) + EVEN_SHARE * even)

  return { ash: shareOf('ash'), judge: shareOf('judge'), warden: shareOf('warden') }
}

/** How likely each line is at the contract; one chosen with seals is certain. */
export function lineOdds({ schools, chosen }: Pick<Knight, 'schools' | 'chosen'>): Odds[] {
  if (chosen !== null) return LINES.map(l => ({ line: l.id, share: l.id === chosen ? 1 : 0 }))
  const odds = schoolOdds(schools)

  return SCHOOLS.flatMap(s => oddsByRarity(LINES.filter(l => l.school === s)).map(({ line, share }) => ({ line, share: share * odds[s] })))
}

/** Numbers from 0 up to 1 that follow from the seed alone (mulberry32). */
export function drawer(seed: number): () => number {
  let state = seed >>> 0

  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let n = Math.imul(state ^ (state >>> 15), state | 1)
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61)

    return ((n ^ (n >>> 14)) >>> 0) / 2 ** 32
  }
}

type Draw = () => number

function pick(odds: readonly Odds[], draw: Draw): LineId {
  let left = draw()
  for (const { line, share } of odds) {
    left -= share
    if (left < 0) return line
  }

  // the shares may add up to a hair less than 1
  return (odds.filter(o => o.share > 0).at(-1) as Odds).line
}

/** A short hash (FNV-1a), so that the file can tell a phase again without its title. */
function hashOf(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)

  return (hash >>> 0).toString(36)
}

const addSeal = (seals: Knight['seals'], line: LineId, count = 1): Knight['seals'] => ({ ...seals, [line]: (seals[line] ?? 0) + count })

function withReveal(knight: Knight, reveal: Omit<Reveal, 'id' | 'stage'>, draw: Draw): Knight {
  const id = `${reveal.kind}-${reveal.level}-${Math.floor(draw() * 2 ** 32).toString(36)}`

  return { ...knight, reveals: [...knight.reveals, { id, ...reveal, stage: stageOf(reveal.level) }].slice(-REVEALS_MAX) }
}

/** The knight reaches a level: its seal, the contract when it has none by then, and the slots of its stages. */
function reach(knight: Knight, level: number, draw: Draw, now: number): Knight {
  const seal = pick(oddsByRarity(LINES), draw)
  const sealed = withReveal({ ...knight, seals: addSeal(knight.seals, seal) }, { kind: 'level', line: seal, level, at: now }, draw)
  if (level < CONTRACT_LEVEL) return sealed
  const isSigning = sealed.line === null
  const line = sealed.line ?? pick(lineOdds(sealed), draw)
  const slots = Array.from({ length: stageOf(level) }, (_, i) => slotOf(line, i + 1))
  const next: Knight = { ...sealed, line, chosen: null, seen: [...new Set([...sealed.seen, ...slots])] }
  if (isSigning) return withReveal(next, { kind: 'pact', line, level, at: now }, draw)

  return stageOf(level) > stageOf(level - 1) ? withReveal(next, { kind: 'rise', line, level, at: now }, draw) : next
}

function withEssence(knight: Knight, kind: keyof typeof DEEDS, draw: Draw, now: number): Knight {
  const { essence, school } = DEEDS[kind]
  const from = levelOf(knight.essence)
  let next: Knight = { ...knight, essence: knight.essence + essence, schools: school === null ? knight.schools : { ...knight.schools, [school]: knight.schools[school] + essence } }
  for (let level = from + 1; level <= levelOf(next.essence); level += 1) next = reach(next, level, draw, now)

  return next
}

/** A beaten dragon leaves a seal of a rare line or better, once for each phase. */
function withDragon(knight: Knight, key: string | undefined, draw: Draw, now: number): Knight {
  if (key === undefined) return knight
  const hash = hashOf(key)
  if (knight.paid.includes(hash)) return knight
  const line = pick(oddsByRarity(LINES.filter(l => l.rarity !== 'common')), draw)

  return withReveal({ ...knight, seals: addSeal(knight.seals, line), paid: [...knight.paid, hash].slice(-PAID_MAX) }, { kind: 'seal', line, level: levelOf(knight.essence), at: now }, draw)
}

/** The knight after these deeds, one after another. The same one when none of them gives anything. */
export function applyDeeds(knight: Knight, deeds: readonly Deed[], seed: number, now: number): Knight {
  const draw = drawer(seed)

  return deeds.reduce((k, { kind, key }) => (kind === 'dragon' ? withDragon(k, key, draw, now) : withEssence(k, kind, draw, now)), knight)
}

/** A knight at level 30 joins the hall and the next one begins. What was not shown yet still is. */
export function sendToHall(knight: Knight, now: number): Knight {
  const { line, seals, seen, hall, reveals, paid } = knight
  if (line === null || levelOf(knight.essence) < HALL_LEVEL) return knight

  return { ...newKnight(now), seals, seen, reveals, paid, hall: [...hall, { line, at: now }].slice(-HALL_MAX) }
}

/** Five seals of a line make it the next contract, until that is signed. Another choice gives the first ones back. */
export function chooseLine(knight: Knight, line: LineId): Knight {
  if (knight.line !== null || knight.chosen === line || levelOf(knight.essence) >= CONTRACT_LEVEL) return knight
  const seals = knight.chosen === null ? knight.seals : addSeal(knight.seals, knight.chosen, SEALS_TO_CHOOSE)
  if ((seals[line] ?? 0) < SEALS_TO_CHOOSE) return knight

  return { ...knight, chosen: line, seals: addSeal(seals, line, -SEALS_TO_CHOOSE) }
}

/** The knight without the reveals a window has begun to show. */
export function takeReveals(knight: Knight, ids: readonly string[]): Knight {
  const reveals = knight.reveals.filter(r => !ids.includes(r.id))

  return reveals.length === knight.reveals.length ? knight : { ...knight, reveals }
}

type Fields = Record<string, unknown>
/** Tells a file that is no knight, from inside the readers of its parts. */
class NoKnight extends Error {}

const REVEAL_KINDS: readonly unknown[] = ['pact', 'rise', 'seal', 'level'] satisfies Array<Reveal['kind']>
const isLine = (value: unknown): value is LineId => LINES.some(l => l.id === value)

function fieldsOf(value: unknown): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new NoKnight()

  return value as Fields
}

function listOf(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new NoKnight()

  return value
}

function textOf(value: unknown): string {
  if (typeof value !== 'string' || value.length > ID_MAX) throw new NoKnight()

  return value
}

function countOf(value: unknown, max = ESSENCE_MAX): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) throw new NoKnight()

  return value
}

const timeOf = (value: unknown): number => Math.floor(typeof value === 'number' && value >= 0 ? value : countOf(value))

/** A line's name; one this version does not know is null. */
function lineIn(value: unknown): LineId | null {
  if (value === null) return null
  const id = textOf(value)

  return isLine(id) ? id : null
}

function revealsIn(value: unknown): Reveal[] {
  return listOf(value).flatMap(entry => {
    const { id, kind, line, stage, level, at } = fieldsOf(entry)
    const reveal = { id: textOf(id), kind: textOf(kind) as Reveal['kind'], line: lineIn(line), stage: countOf(stage), level: countOf(level), at: timeOf(at) }

    return REVEAL_KINDS.includes(kind) && (reveal.line !== null || line === null) ? [reveal] : []
  })
}

function hallIn(value: unknown): Knight['hall'] {
  return listOf(value).flatMap(entry => {
    const { line, at } = fieldsOf(entry)
    const known = { line: lineIn(line), at: timeOf(at) }

    return known.line === null ? [] : [{ line: known.line, at: known.at }]
  })
}

function sealsIn(value: unknown): Knight['seals'] {
  const seals = fieldsOf(value)

  return Object.fromEntries(LINES.filter(l => Object.hasOwn(seals, l.id)).map(l => [l.id, countOf(seals[l.id])]))
}

const SLOTS: readonly string[] = LINES.flatMap(l => STAGE_LEVELS.map((_, i) => slotOf(l.id, i + 1)))

function knightIn(value: unknown): Knight {
  const file = fieldsOf(value)
  if (file.v !== 1) throw new NoKnight()
  const { ash, judge, warden } = fieldsOf(file.schools)

  return {
    v: 1,
    essence: countOf(file.essence),
    schools: { ash: countOf(ash), judge: countOf(judge), warden: countOf(warden) },
    line: lineIn(file.line),
    chosen: lineIn(file.chosen),
    seals: sealsIn(file.seals),
    seen: [...new Set(listOf(file.seen).map(textOf))].filter(s => SLOTS.includes(s)),
    hall: hallIn(file.hall).slice(-HALL_MAX),
    reveals: revealsIn(file.reveals).slice(-REVEALS_MAX),
    paid: listOf(file.paid).map(textOf).slice(-PAID_MAX),
    bornAt: timeOf(file.bornAt),
  }
}

/** The knight a file holds; undefined when it is none. Fields and lines this version does not know are left out. */
export function parseKnight(text: string): Knight | undefined {
  if (text.length > FILE_MAX) return undefined
  try {
    return knightIn(JSON.parse(text))
  } catch {
    return undefined
  }
}
