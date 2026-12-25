import { expect, test } from 'claude-code/testing'

import type { Deed, Knight, LineId } from '../types'
import { DEEDS, FILE_MAX, HALL_MAX, PAID_MAX, REVEALS_MAX, applyDeeds, chooseLine, drawer, essenceAt, figureOf, levelOf, levelProgress, lineOdds, lineOf, newKnight, parseKnight, schoolOdds, sendToHall, stageOf, takeReveals } from './knight'

const NOW = 1_700_000_000_000
const SEED = 7
const knight = (more: Partial<Knight> = {}): Knight => ({ ...newKnight(NOW), ...more })
const deeds = (kind: Deed['kind'], count: number): Deed[] => Array.from({ length: count }, () => ({ kind }))
/** Prompts alone: one essence each, and no school is fed. */
const grown = (from: Knight, essence: number, seed = SEED): Knight => applyDeeds(from, deeds('prompt', essence), seed, NOW)
const sealsOf = (k: Knight): number => Object.values(k.seals).reduce((sum, n) => sum + n, 0)
const sum = (shares: readonly number[]): number => shares.reduce((a, b) => a + b, 0)
const near = (value: number, wanted: number): void => expect(Math.abs(value - wanted)).toBeLessThan(1e-9)
const shareOf = (k: Pick<Knight, 'schools' | 'chosen'>, line: LineId): number => lineOdds(k).find(o => o.line === line)?.share ?? -1

test('a level is reached at its essence and not one before', async () => {
  for (const [level, essence] of [[2, 16], [5, 160], [12, 1056], [20, 3040], [30, 6960]] as const) {
    expect(essenceAt(level)).toBe(essence)
    expect(levelOf(essence - 1)).toBe(level - 1)
    expect(levelOf(essence)).toBe(level)
  }
  expect(levelOf(0)).toBe(1)
  for (let level = 1; level < 1200; level += 1) expect(levelOf(essenceAt(level))).toBe(level)
})

test('the bar of a level fills from zero to what the next one costs', async () => {
  expect(levelProgress(0)).toEqual({ level: 1, into: 0, needed: 16 })
  expect(levelProgress(159)).toEqual({ level: 4, into: 63, needed: 64 })
  expect(levelProgress(160)).toEqual({ level: 5, into: 0, needed: 80 })
})

test('a knight changes its stage at levels 5, 12, 20 and 30, and has no name before', async () => {
  expect([1, 4, 5, 11, 12, 19, 20, 29, 30, 99].map(stageOf)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4])
  expect(figureOf(knight({ essence: 159 }))).toBe('nameless')
  expect(figureOf(knight({ essence: 160, line: 'tree' }))).toBe('tree-1')
  expect(figureOf(knight({ essence: 3040, line: 'seraph' }))).toBe('seraph-3')
  expect(figureOf(knight({ essence: 3040 }))).toBe('nameless')
})

test('the schools share nine tenths by what fed them, ash by a quarter, and one tenth evenly', async () => {
  const even = schoolOdds({ ash: 0, judge: 0, warden: 0 })
  near(even.ash, 1 / 3)
  near(even.warden, 1 / 3)
  const fed = schoolOdds({ ash: 400, judge: 100, warden: 0 })
  near(fed.ash, 0.45 + 0.1 / 3)
  near(fed.judge, fed.ash)
  near(fed.warden, 0.1 / 3)
  near(sum(Object.values(fed)), 1)
})

test('the lines share the odds of their school, and a chosen line is certain', async () => {
  const schools = { ash: 0, judge: 30, warden: 10 }
  near(sum(lineOdds({ schools, chosen: null }).map(o => o.share)), 1)
  near(shareOf({ schools, chosen: null }, 'dragon'), 0.1 / 3)
  near(shareOf({ schools, chosen: null }, 'seraph'), 0.9 * 0.75 + 0.1 / 3)
  expect(shareOf({ schools, chosen: 'dragon' }, 'dragon')).toBe(1)
  expect(shareOf({ schools, chosen: 'dragon' }, 'seraph')).toBe(0)
})

test('the same seed draws the same, another one does not', async () => {
  const three = (seed: number): number[] => {
    const draw = drawer(seed)

    return [draw(), draw(), draw()]
  }
  expect(three(1)).toEqual(three(1))
  expect(three(1)).not.toEqual(three(2))
  expect(three(1).every(n => n >= 0 && n < 1)).toBe(true)
  expect(grown(knight(), 1100, 3)).toEqual(grown(knight(), 1100, 3))
})

test('each deed gives its essence and feeds its school', async () => {
  const all: Deed[] = (['prompt', 'edit', 'task', 'agent', 'test', 'commit'] as const).map(kind => ({ kind }))
  expect(applyDeeds(knight(), all, SEED, NOW)).toEqual(knight({ essence: 15, schools: { ash: 6, judge: 3, warden: 3 } }))
  expect(applyDeeds(knight(), [{ kind: 'merge' }], SEED, NOW)).toEqual(knight({ essence: 15 }))
  expect(DEEDS.merge.essence).toBe(15)
})

test('one level gives one seal and one reveal', async () => {
  const before = knight({ essence: 15 })
  const after = grown(before, 1)
  expect(sealsOf(after)).toBe(1)
  expect(after.reveals).toHaveLength(1)
  expect(after.reveals[0]).toMatchObject({ kind: 'level', level: 2, stage: 0, at: NOW })
  expect(after.seals[after.reveals[0]?.line as LineId]).toBe(1)
  expect(before).toEqual(knight({ essence: 15 }))
})

test('many levels in one call give every seal, slot and reveal on the way', async () => {
  const after = grown(knight(), 1056)
  expect(levelOf(after.essence)).toBe(12)
  expect(sealsOf(after)).toBe(11)
  expect(after.line).not.toBe(null)
  expect(after.seen).toEqual([`${after.line}-1`, `${after.line}-2`])
  expect(after.reveals.filter(r => r.kind === 'level').map(r => r.level)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
  expect(after.reveals.filter(r => r.kind !== 'level').map(r => [r.kind, r.line, r.stage, r.level])).toEqual([['pact', after.line, 1, 5], ['rise', after.line, 2, 12]])
  expect(new Set(after.reveals.map(r => r.id)).size).toBe(after.reveals.length)
  const full = grown(after, 6960 - 1056)
  expect(full.line).toBe(after.line)
  expect(full.seen).toHaveLength(4)
  expect(full.reveals).toHaveLength(REVEALS_MAX)
  expect(full.reveals.at(-1)).toMatchObject({ kind: 'rise', stage: 4, level: 30 })
})

test('the contract is drawn by what fed the schools at that moment', async () => {
  const lines = { dragon: 0, seraph: 0, tree: 0 }
  const fed = knight({ essence: 159, schools: { ash: 0, judge: 120, warden: 0 } })
  for (let seed = 0; seed < 2000; seed += 1) lines[grown(fed, 1, seed).line ?? 'dragon'] += 1
  expect(Math.abs(lines.seraph / 2000 - (0.9 + 0.1 / 3))).toBeLessThan(0.02)
  expect(lines.dragon).toBeGreaterThan(0)
  expect(lines.tree).toBeGreaterThan(0)
})

test('seals come by rarity alone', async () => {
  const total = 5000
  const counts = { dragon: 0, seraph: 0, tree: 0 }
  const almost = knight({ essence: 15, schools: { ash: 0, judge: 0, warden: 9000 } })
  for (let seed = 0; seed < total; seed += 1) counts[grown(almost, 1, seed).reveals[0]?.line ?? 'dragon'] += 1
  expect(Math.abs(counts.dragon / total - 28 / 40)).toBeLessThan(0.025)
  expect(Math.abs(counts.seraph / total - 9 / 40)).toBeLessThan(0.025)
  expect(Math.abs(counts.tree / total - 3 / 40)).toBeLessThan(0.02)
})

test('a dragon gives one seal of a rare line or better, once for each phase', async () => {
  const deed: Deed = { kind: 'dragon', key: 'a phase' }
  const once = applyDeeds(knight(), [deed, deed], SEED, NOW)
  expect(once.essence).toBe(0)
  expect(sealsOf(once)).toBe(1)
  expect(once.reveals).toHaveLength(1)
  expect(once.reveals[0]).toMatchObject({ kind: 'seal', level: 1, stage: 0 })
  expect(lineOf(once.reveals[0]?.line as LineId).rarity).not.toBe('common')
  expect(JSON.stringify(once)).not.toContain('a phase')
  expect(applyDeeds(once, [deed], SEED + 1, NOW)).toBe(once)
  expect(sealsOf(applyDeeds(once, [{ kind: 'dragon', key: 'another' }], SEED, NOW))).toBe(2)
  expect(applyDeeds(once, [{ kind: 'dragon' }], SEED, NOW)).toBe(once)
  const many = applyDeeds(knight(), Array.from({ length: PAID_MAX + 5 }, (_, i): Deed => ({ kind: 'dragon', key: `phase ${i}` })), SEED, NOW)
  expect(many.paid).toHaveLength(PAID_MAX)
  expect(applyDeeds(many, [{ kind: 'dragon', key: `phase ${PAID_MAX + 4}` }], SEED, NOW)).toBe(many)
})

test('five seals choose the line of the contract, and are given back when another is chosen', async () => {
  const rich = knight({ essence: 150, seals: { dragon: 6, tree: 5 } })
  const first = chooseLine(rich, 'dragon')
  expect(first).toMatchObject({ chosen: 'dragon', seals: { dragon: 1, tree: 5 } })
  expect(chooseLine(first, 'dragon')).toBe(first)
  const second = chooseLine(first, 'tree')
  expect(second).toMatchObject({ chosen: 'tree', seals: { dragon: 6, tree: 0 } })
  expect(chooseLine(second, 'seraph')).toBe(second)
  for (let seed = 0; seed < 50; seed += 1) expect(grown(second, 10, seed)).toMatchObject({ line: 'tree', chosen: null })
})

test('a line cannot be chosen without five seals, from level 5 on, or beside a contract', async () => {
  for (const k of [knight({ seals: { dragon: 4 } }), knight({ essence: 160, seals: { dragon: 9 } }), knight({ line: 'tree', seals: { dragon: 9 } })]) expect(chooseLine(k, 'dragon')).toBe(k)
})

test('a knight of level 30 goes to the hall, and the next one keeps what was gathered', async () => {
  const young = knight({ essence: 6959, line: 'tree' })
  expect(sendToHall(young, NOW)).toBe(young)
  const old = knight({ essence: 7000, line: 'tree', schools: { ash: 5, judge: 6, warden: 7 }, seals: { dragon: 3 }, seen: ['tree-1', 'tree-4'], paid: ['abc'], hall: [{ line: 'dragon', at: 1 }] })
  const next = sendToHall(old, NOW + 5)
  expect(next).toEqual({ ...newKnight(NOW + 5), seals: { dragon: 3 }, seen: ['tree-1', 'tree-4'], paid: ['abc'], hall: [{ line: 'dragon', at: 1 }, { line: 'tree', at: NOW + 5 }] })
  expect(levelOf(next.essence)).toBe(1)
})

test('what the hall was sent without having been shown is still shown', async () => {
  const old = grown(knight(), 6960)
  expect(sendToHall(old, NOW).reveals).toEqual(old.reveals)
})

test('a reveal that was taken is gone, the others stay', async () => {
  const k = grown(knight(), 160)
  const [first, ...rest] = k.reveals
  expect(takeReveals(k, [first?.id ?? '']).reveals).toEqual(rest)
  expect(takeReveals(k, ['unknown'])).toBe(k)
})

test('a knight written and read again is the same', async () => {
  const k = applyDeeds(sendToHall(grown(knight(), 7000), NOW), [{ kind: 'commit' }, { kind: 'dragon', key: 'x' }], SEED, NOW)
  expect(parseKnight(JSON.stringify(k))).toEqual(k)
})

test('what is no knight is not read as one', async () => {
  const good = grown(knight(), 200)
  const text = JSON.stringify(good)
  for (const junk of ['', 'null', '[]', '7', '"x"', '{}', '{', text.slice(0, 40), text.slice(0, -1), `${text}}`, '['.repeat(100_000)]) expect(parseKnight(junk)).toBe(undefined)
  const bad: object[] = [
    { v: 2 }, { essence: -1 }, { essence: 1.5 }, { essence: '7' }, { essence: null }, { essence: 1e300 }, { schools: { ash: 1, judge: 1 } }, { schools: { ash: 1, judge: 1, warden: 'x' } },
    { schools: null }, { line: 5 }, { chosen: {} }, { seals: [] }, { seals: { dragon: -1 } }, { seen: 'tree-1' }, { seen: [1] }, { hall: {} }, { hall: [{ line: 'tree' }] }, { hall: [null] },
    { reveals: [{ id: 'a' }] }, { reveals: 3 }, { paid: [7] }, { bornAt: 'now' },
  ]
  for (const change of bad) expect([change, parseKnight(JSON.stringify({ ...good, ...change }))]).toEqual([change, undefined])
})

test('unknown fields and lines are left out', async () => {
  const k = knight({ essence: 200, line: 'tree', seals: { tree: 1 }, seen: ['tree-1'] })
  const strange = { ...k, mood: 'good', seals: { tree: 1, golem: 4 }, seen: ['golem-1', 'tree-1', 'tree-9'], hall: [{ line: 'golem', at: 1 }], reveals: [{ id: 'a', kind: 'pact', line: 'golem', stage: 1, level: 5, at: 1 }] }
  expect(parseKnight(JSON.stringify(strange))).toEqual(k)
  expect(parseKnight(JSON.stringify({ ...k, line: 'golem', chosen: 'constructor' }))).toEqual({ ...k, line: null })
})

test('a knight without a contract past level 5 gets one at the next level', async () => {
  const lost = knight({ essence: 1055 })
  const next = grown(lost, 1)
  expect(next.line).not.toBe(null)
  expect(next.seen).toEqual([`${next.line}-1`, `${next.line}-2`])
})

test('a file of a hostile size is refused, long lists are cut to their newest entries', async () => {
  const k = knight()
  expect(parseKnight(JSON.stringify({ ...k, mood: 'x'.repeat(FILE_MAX) }))).toBe(undefined)
  const hall = Array.from({ length: HALL_MAX + 20 }, (_, at) => ({ line: 'tree', at }))
  const paid = Array.from({ length: PAID_MAX + 20 }, (_, i) => `h${i}`)
  const cut = parseKnight(JSON.stringify({ ...k, hall, paid, seen: Array.from({ length: 500 }, () => 'tree-1') }))
  expect(cut?.hall).toHaveLength(HALL_MAX)
  expect(cut?.hall.at(-1)?.at).toBe(HALL_MAX + 19)
  expect(cut?.paid).toHaveLength(PAID_MAX)
  expect(cut?.seen).toEqual(['tree-1'])
})

test('the largest knight there can be still fits its file', async () => {
  const reveals = Array.from({ length: REVEALS_MAX }, (_, i) => ({ id: `level-9999-${'z'.repeat(8)}${i}`, kind: 'level' as const, line: 'dragon' as const, stage: 4, level: 9999, at: NOW }))
  const k = knight({ hall: Array.from({ length: HALL_MAX }, () => ({ line: 'dragon' as const, at: NOW })), paid: Array.from({ length: PAID_MAX }, () => 'zzzzzzz'), reveals })
  expect(JSON.stringify(k).length * 2).toBeLessThan(FILE_MAX)
})
