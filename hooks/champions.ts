import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Boss, Knight, Reveal } from '../types'
import { decode } from './canvas'
import { BLOW_MS, isFigure, parseFigure } from './champion'
import type { Champion, Figure } from './champion'
import { editKnight } from './deeds'
import type { FigureName } from './figures'
import { figureOf, lineOf, takeReveals } from './knight'
import { CHANGES_MS } from './rise'
import type { Due } from './show'
import { SCHOOL_GLOW } from './schools'
import { logOnce } from './watch'

const knightAtom = atom({ plugin: 'task-progress', key: 'knight' } as const, null as Knight | null)
const bossAtom = atom({ plugin: 'task-progress', key: 'boss' } as const, null as Boss | null)
const strikeAtom = atom({ plugin: 'task-progress', key: 'strikeAt' } as const, 0)

const FOLDER = 'assets/knights'
const DRAGON: FigureName = 'boss'
/** The seals named in one toast. */
const SEALS_NAMED = 3

/** Pictures that were read; null for one that cannot be. */
let figures = new Map<FigureName, Figure | null>()
/** The figure that stands in the painting: the knight's, or the one before it until its rise has been seen. */
let standing: FigureName | undefined
/** Reveals this session has taken up. */
let taken = new Set<string>()
/** They are being taken out of the file right now. */
let isTaking = false
/** After the file was not to be had it is left alone until then. */
let restsUntil = 0
/** The time between two tries. */
const RETRY_MS = 30_000

export function resetChampionsState(): void {
  figures = new Map()
  standing = undefined
  taken = new Set()
  isTaking = false
  restsUntil = 0
}

async function figure($: EngineInterface, name: FigureName): Promise<Figure | null> {
  const known = figures.get(name)
  if (known !== undefined) return known
  let found: Figure | undefined
  try {
    const { base64 } = await $.fs.read(`${$.plugin.root}/${FOLDER}/${name}.bin`, { as: 'bytes' })
    found = parseFigure(name, decode(base64 ?? ''))
    if (found === undefined) await logOnce($, 'a figure cannot be read', new Error(name))
  } catch (error) {
    // it is asked for again at the next drawing
    await logOnce($, 'could not read a figure', error)

    return null
  }
  figures.set(name, found ?? null)

  return found ?? null
}

const named = (name: string): FigureName => (isFigure(name) ? name : 'nameless')
const isShown = ({ kind }: Reveal): boolean => kind === 'pact' || kind === 'rise'

/** What stood there before a contract or a new stage. */
const before = ({ kind, line, stage }: Reveal): FigureName => named(kind === 'rise' && line !== null && stage > 1 ? `${line}-${stage - 1}` : 'nameless')

/** The figure to draw: the knight's own once its rises have been seen. */
function standingOf(knight: Knight): FigureName {
  const waits = knight.reveals.find(isShown)
  if (standing === undefined) standing = waits === undefined ? named(figureOf(knight)) : before(waits)
  // a new knight, or one that another session has shown
  else if (waits === undefined && taken.size === 0) standing = named(figureOf(knight))

  return standing
}

/** Those who stand in the painting now. Nobody does before the knight's file was read. */
export async function championsNow($: EngineInterface): Promise<Champion[]> {
  const knight = await read($, knightAtom)
  const boss = await read($, bossAtom)
  const own = knight === null ? null : await figure($, standingOf(knight))
  const beast = boss === null ? null : await figure($, DRAGON)
  const strikeAt = await read($, strikeAtom)
  const glow = SCHOOL_GLOW[knight?.line == null ? 'none' : lineOf(knight.line).school]

  return [
    ...(own === null ? [] : [{ figure: own, seat: 'left' as const, strikeAt, comesAt: 0, fallsAt: 0, glow }]),
    ...(boss === null || beast === null ? [] : [{ figure: beast, seat: 'right' as const, strikeAt: boss.hitAt, comesAt: boss.comesAt, fallsAt: boss.fallsAt, glow: null }]),
  ]
}

/** The knight strikes. */
export async function strike($: EngineInterface, now: number): Promise<void> {
  await update($, strikeAtom, () => now)
}

/** Ends a blow that is over, so that its figure takes no more room than it needs. */
export async function restChampions($: EngineInterface, now: number): Promise<void> {
  const at = await read($, strikeAtom)
  if (at !== 0 && now - at >= BLOW_MS) await update($, strikeAtom, last => (last === at ? 0 : last))
  const boss = await read($, bossAtom)
  if (boss !== null && boss.hitAt !== 0 && now - boss.hitAt >= BLOW_MS) await update($, bossAtom, b => (b === null || b.hitAt !== boss.hitAt ? b : { ...b, hitAt: 0 }))
}

/** What a level gave, in one line. */
function sayLevels(reveals: readonly Reveal[]): string {
  const levels = reveals.filter(r => r.kind === 'level')
  const seals = [...new Set(reveals.flatMap(r => (r.line !== null && (r.kind === 'level' || r.kind === 'seal') ? [lineOf(r.line).name] : [])))]
  const top = Math.max(0, ...levels.map(r => r.level))
  const parts = [...(top > 0 ? [`Hiệp sĩ lên cấp ${top}`] : ['Rồng để lại báu vật']), ...(seals.length > 0 ? [`ấn ${seals.slice(0, SEALS_NAMED).join(', ')}`] : [])]

  return `✦ ${parts.join(' · nhận ')}`
}

const sayRise = ({ kind, line, stage }: Reveal): string => (line === null ? '' : kind === 'pact' ? `✦ Khế ước: ${lineOf(line).name}` : `✦ ${lineOf(line).name} lên bậc ${stage}`)

/** Takes what no window has shown out of the shared file, tells it, and gives the show that is due. `canShow` is false where nothing moves: the new figure just stands there. */
export async function revealKnight($: EngineInterface, now: number, canShow: boolean): Promise<Due | undefined> {
  const knight = await read($, knightAtom)
  const news = (knight?.reveals ?? []).filter(r => !taken.has(r.id))
  if (knight === null || news.length === 0 || now < restsUntil) return undefined
  standingOf(knight)
  for (const { id } of news) taken.add(id)
  // another session may have been faster: only what is still in the file is this one's to show
  let own: Reveal[] = []
  isTaking = true
  const left = await editKnight($, k => {
    own = k.reveals.filter(r => news.some(n => n.id === r.id))

    return takeReveals(k, own.map(r => r.id))
  })
  isTaking = false
  if (left === undefined) {
    restsUntil = now + RETRY_MS
    for (const { id } of news) taken.delete(id)

    return undefined
  }
  const small = own.filter(r => !isShown(r))
  if (small.length > 0) $.ui.toast(sayLevels(small))
  const shown = own.filter(isShown)
  const big = shown.at(-1)
  for (const earlier of shown.slice(0, -1)) $.ui.toast(sayRise(earlier))
  if (big !== undefined && canShow) return { kind: big.kind === 'pact' ? 'pact' : 'rise', from: 0, to: 0, title: sayRise(big), foundAt: now }
  if (big !== undefined) $.ui.toast(sayRise(big))
  await standAsIs($)

  return undefined
}

/** The knight's own figure takes its place. */
export async function standAsIs($: EngineInterface): Promise<void> {
  const knight = await read($, knightAtom)
  taken = new Set()
  if (knight === null) return
  const next = named(figureOf(knight))
  if (next === standing) return
  standing = next
  $.ui.invalidate('ui.render')
}

/** A rise that was taken up and will not play any more: its figure takes its place. */
export async function endLostRise($: EngineInterface): Promise<void> {
  if (taken.size > 0 && !isTaking) await standAsIs($)
}

/** In a rise the new figure comes where the light hides the change. */
export async function changeInLight($: EngineInterface, ms: number): Promise<void> {
  if (ms >= CHANGES_MS && taken.size > 0) await standAsIs($)
}
