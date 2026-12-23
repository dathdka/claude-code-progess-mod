import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Board, SessionRow, Show } from '../types'
import { decode, parseScene, viewOf } from './canvas'
import { PANE } from './constants'
import { showEnds, showOf } from './fireworks'
import type { Burst } from './fireworks'
import { pressTask, refreshBoard } from './flowstate'
import { hasPictures } from './picture'
import type { CellPixels } from './picture'
import { FRAME_MS, paintTile, resetStage, tilesOf, zoneAt } from './stage'
import { parseSprites } from './sprites'
import type { Art, Rgba, Stage, Tile } from './stage'
import { fillTell } from './tell'
import type { Touch } from './touch'
import { seatSessions, towerId } from './towers'
import type { Tower } from './towers'
import { houseId, housesOf } from './village'
import { logOnce } from './watch'

/** How often the painting is checked for something that should move. */
export const PULSE_MS = 1000
export const TOUCH_KEY = 'touch'
const SCENE_FILE = 'assets/citadel/scene.bin'
const SPRITES_FILE = 'assets/citadel/sprites.bin'
/** Frames in a row that reached no picture before the animation rests: a pane just drawn has its pictures a moment later. */
const MAX_MISSES = 10
/** Fireworks wait for the user to look at the window, but not longer than this. */
const SHOW_WAIT_MS = 3_600_000
/** More tasks than this at once are an older history just read, not news. */
const MAX_NEW_TASKS = 3
const SETTLE_MS = 200

const boardAtom = atom({ plugin: 'task-progress', key: 'board' } as const, null as Board | null)
const sessions = atom({ plugin: 'task-progress', key: 'sessions' } as const, [] as SessionRow[])
const showAtom = atom({ plugin: 'task-progress', key: 'show' } as const, null as Show | null)
const hovered = atom({ plugin: 'task-progress', key: 'hovered' } as const, '')

let isMotionOn = true
/** The computer asks for less motion: lights stand still and there are no fireworks. */
let isStill = false
let isRunning = false
let art: Art | undefined
let stage: Stage | undefined
let towers: Tower[] = []
/** The tasks that had reached production at the last read; undefined before the first. */
let knownBuilt: ReadonlySet<string> | undefined
let waitingShow: { title: string; foundAt: number } | undefined

/** What the pointer is on in the painting: the id of a tower or a house, '' for neither. */
export async function pointedAt($: EngineInterface): Promise<string> {
  return read($, hovered)
}

/** What is painted over the picture now. */
export type Living = { stage: Stage; tiles: Array<Tile & Rgba> }

export function configureLiving(options: Readonly<Record<string, unknown>>): void {
  isMotionOn = options.isMotionOn !== false
  isStill = false
  isRunning = false
  art = undefined
  stage = undefined
  towers = []
  knownBuilt = undefined
  waitingShow = undefined
  resetStage()
}

/** Whether this terminal opens the picture files itself. */
export async function showsPictures($: EngineInterface): Promise<boolean> {
  const [term, tmux, ssh] = await Promise.all([$.env.get('TERM'), $.env.get('TMUX'), $.env.get('SSH_CONNECTION')])

  return hasPictures({ term, tmux, ssh })
}

/** Reads the painting's pixels; without them the pane shows the plain picture. */
export async function loadScene($: EngineInterface): Promise<void> {
  try {
    if (!(await showsPictures($))) return
    const [painting, cuts] = await Promise.all([SCENE_FILE, SPRITES_FILE].map(file => $.fs.read(`${$.plugin.root}/${file}`, { as: 'bytes' })))
    const scene = parseScene(decode(painting?.base64 ?? ''))
    const sprites = parseSprites(decode(cuts?.base64 ?? ''))
    art = scene === undefined || sprites === undefined ? undefined : { scene, sprites }
    if (art === undefined) await logOnce($, 'the painting has no pixels to paint on', new Error(SCENE_FILE))
    else $.ui.invalidate('ui.render')
  } catch (error) {
    await logOnce($, 'could not read the painting', error)
  }
}

const burstsOf = (show: Show | null): Burst[] => (show === null ? [] : showOf(show.seed))

/** Sets the stage for a picture of this size and paints its tiles as they are at `now`; undefined until the pixels are read. */
export async function setStage($: EngineInterface, size: { columns: number; rows: number }, cell: CellPixels, lit: number, now: number): Promise<Living | undefined> {
  if (art === undefined) return undefined
  const painting = art
  towers = seatSessions(await read($, sessions), towers)
  const show = await read($, showAtom)
  const bursts = burstsOf(show)
  const next: Stage = { view: viewOf(size.columns, size.rows, cell), lit, towers, houses: housesOf((await read($, boardAtom))?.built ?? []) }
  stage = next

  return { stage: next, tiles: tilesOf(next, bursts).map(t => ({ ...t, ...paintTile(painting, next, t, now, bursts, now - (show?.at ?? now)) })) }
}

/** One frame of all that moves; false when nothing moves, or none of it is on the screen. */
async function drawFrame($: EngineInterface): Promise<boolean> {
  if (art === undefined || stage === undefined) return false
  const now = await $.clock.now()
  const show = await read($, showAtom)
  const bursts = burstsOf(show)
  const moving = tilesOf(stage, bursts).filter(t => t.kind !== 'village')
  let isSeen = false
  for (const tile of moving) {
    const source = paintTile(art, stage, tile, now, bursts, now - (show?.at ?? now))
    const drawn = await $.ui.blit({ requestId: PANE, key: tile.key, source })
    isSeen ||= !('deny' in drawn && drawn.deny !== undefined)
  }

  return isSeen
}

/** Nobody looks at a window without the focus: its lights rest. A terminal that does not tell counts as looked at. */
async function isWatched($: EngineInterface): Promise<boolean> {
  return (await read($, { plugin: 'engine', key: 'focus' } as const)) !== 'blurred'
}

async function endShow($: EngineInterface): Promise<void> {
  const show = await read($, showAtom)
  if (show !== null && (await $.clock.now()) - show.at > showEnds(showOf(show.seed))) await update($, showAtom, () => null)
}

/** Runs the lights and the fireworks until nothing moves or nobody looks. */
async function animate($: EngineInterface): Promise<void> {
  if (isRunning || !isMotionOn || isStill) return
  isRunning = true
  try {
    for (let misses = 0; misses < MAX_MISSES && (await isWatched($)); ) {
      misses = (await drawFrame($)) ? 0 : misses + 1
      await endShow($)
      await $.clock.sleep(FRAME_MS)
    }
  } catch (error) {
    await logOnce($, 'the painting stopped moving', error)
  } finally {
    isRunning = false
  }
}

async function beginShow($: EngineInterface): Promise<void> {
  if (!isMotionOn || isStill || art === undefined) return
  const now = await $.clock.now()
  // the pictures of the sky are drawn with the first redraw: the rockets start after it
  await update($, showAtom, last => last ?? { at: now + SETTLE_MS, seed: Math.floor(now / 1000) % 1000 })
  void animate($)
}

/** Starts what should move and does not: the lights when the window is looked at again, the fireworks that waited for it. */
export async function pulse($: EngineInterface): Promise<void> {
  try {
    if (stage === undefined || !(await isWatched($))) return
    await endShow($)
    const waited = waitingShow
    if (waited !== undefined) {
      waitingShow = undefined
      if ((await $.clock.now()) - waited.foundAt < SHOW_WAIT_MS && isMotionOn && !isStill) {
        $.ui.toast(`✦ Đã lên master: ${waited.title}`)
        await beginShow($)
      }
    }
    if (!isRunning && tilesOf(stage, burstsOf(await read($, showAtom))).some(t => t.kind !== 'village')) void animate($)
  } catch (error) {
    await logOnce($, 'could not start the painting', error)
  }
}

/** After each read of the board: a task that has newly reached production is due its fireworks. The first read only tells which are old. */
async function noteBuilt($: EngineInterface): Promise<void> {
  const board = await read($, boardAtom)
  if (board === null || board.at === 0) return
  const built = board.built ?? []
  const fresh = knownBuilt === undefined ? [] : built.filter(b => knownBuilt?.has(b.key) !== true)
  knownBuilt = new Set([...(knownBuilt ?? []), ...built.map(b => b.key)])
  const newest = [...fresh].sort((a, b) => b.at - a.at)[0]
  if (newest === undefined || fresh.length > MAX_NEW_TASKS) return
  waitingShow = { title: newest.title, foundAt: await $.clock.now() }
  await pulse($)
}

/** Reads the board, then looks for what has newly reached production. */
export async function readBoard($: EngineInterface): Promise<void> {
  await refreshBoard($)
  try {
    await noteBuilt($)
  } catch (error) {
    await logOnce($, 'could not tell what is new on the board', error)
  }
}

/** A press on a tower fills the prompt box, on a house opens its task or copies its link, on the sky fires the fireworks. */
async function pressZone($: EngineInterface, id: string): Promise<void> {
  const rows = await read($, sessions)
  const row = rows.find(r => towerId(r.sessionId) === id)
  if (row !== undefined) return fillTell($, row, rows)
  const board = await read($, boardAtom)
  const built = (board?.built ?? []).find(b => houseId(b.key) === id)
  if (built === undefined) return id === '' ? beginShow($) : undefined
  if (board?.tasks.some(t => t.key === built.key) === true) return pressTask($, built.key, false, PANE)
  if (built.link === '') {
    $.ui.toast(`Không có link MR của: ${built.title}`)

    return
  }
  const { isCopied } = await $.ui.copy({ text: built.link, surface: 'terminal' })
  $.ui.toast(isCopied ? `Đã copy link MR của: ${built.title}` : 'Không copy được')
}

const isTouch = (data: unknown): data is Touch => typeof data === 'object' && data !== null && typeof (data as Touch).x === 'number' && typeof (data as Touch).y === 'number'

/** The pointer did something over the painting. The state is written only when it comes to another thing, as each write redraws the pane. */
export async function touched($: EngineInterface, data: unknown): Promise<void> {
  if (!isTouch(data) || stage === undefined) return
  isStill = data.isMotionReduced === true
  if (data.type === 'ready') return
  const id = data.type === 'leave' ? '' : zoneAt(stage, data.x, data.y)
  if ((await read($, hovered)) !== id) await update($, hovered, () => id)
  if (data.type === 'up' && data.button === 'left') await pressZone($, id)
}
