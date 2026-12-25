import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Board, Boss, Foe, Omen, SessionRow, Show } from '../types'
import { resetAwaken } from './awaken'
import { parseTitles } from './banner'
import { decode, parseScene, viewOf } from './canvas'
import { changeInLight, championsNow, endLostRise, resetChampionsState, restChampions, revealKnight, standAsIs } from './champions'
import { PANE } from './constants'
import { pressTask, refreshBoard } from './flowstate'
import { askShow, forgetShows, isShowWaiting, resetMoments, settle, takeShow } from './moments'
import { hasPictures } from './picture'
import type { CellPixels } from './picture'
import { SETTLE_MS, knownShow, showLasts } from './show'
import type { Due } from './show'
import { NO_OMEN } from './sky'
import { DRAGON_ID, FRAME_MS, KNIGHT_ID, isShowReady, isTileMoving, paintTile, poseAwaken, readyStep, resetStage, tilesOf, zoneAt } from './stage'
import { parseSprites } from './sprites'
import type { Art, Rgba, Stage, Tile } from './stage'
import { FOE_MS } from './foe'
import { litDuring } from './deskmotion'
import { showView } from './planstate'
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
const TITLES_FILE = 'assets/citadel/titles.bin'
/** A show repaints its own tiles this often; the lights and the sky keep their own pace. */
const SHOW_FRAME_MS = 50
/** The awakening repaints the whole picture. */
const WHOLE_FRAME_MS = 66
/** The rest between two steps of making a show ready: the session draws in it. */
const BREATH_MS = 4
/** Frames in a row that reached no picture before the animation rests: a pane just drawn has its pictures a moment later. */
const MAX_MISSES = 10
/** More tasks than this at once are an older history just read, not news. */
const MAX_NEW_TASKS = 3
/** Without a painting for this long the knight's news are told in words alone. */
const BLIND_MS = 60_000

const boardAtom = atom({ plugin: 'task-progress', key: 'board' } as const, null as Board | null)
const sessions = atom({ plugin: 'task-progress', key: 'sessions' } as const, [] as SessionRow[])
const showAtom = atom({ plugin: 'task-progress', key: 'show' } as const, null as Show | null)
const omenAtom = atom({ plugin: 'task-progress', key: 'omen' } as const, NO_OMEN as Omen)
const foeAtom = atom({ plugin: 'task-progress', key: 'foe' } as const, null as Foe | null)
const bossAtom = atom({ plugin: 'task-progress', key: 'boss' } as const, null as Boss | null)
const hovered = atom({ plugin: 'task-progress', key: 'hovered' } as const, '')

let isMotionOn = true
/** The computer asks for less motion: lights stand still and there are no fireworks. */
let isStill = false
let isRunning = false
/** A show is being looked for or made ready: a second call has nothing to do. */
let isBeginning = false
let art: Art | undefined
/** The painting was last drawn in the desktop app, which plays its animations by itself: nothing is painted here. */
let isDesk = false
/** When the desktop app's painting is next drawn anew by itself; 0 for never. */
let deskChangesAt = 0
let stage: Stage | undefined
let towers: Tower[] = []
/** The tasks that had reached production at the last read; undefined before the first. */
let knownBuilt: ReadonlySet<string> | undefined
/** Since when there is no painting to show anything on; undefined while there is one. */
let blindSince: number | undefined
/** The tiles that moved in the last frame: one that comes to rest is painted once more, as it stays. */
let restless: ReadonlySet<string> = new Set()
/** When the lights and the sky were last painted. */
let slowAt = 0
/** When every tile was last refused: the pane is closed, or too small for the painting. Undefined while it is seen. */
let hiddenAt: number | undefined
/** How long the painting rests then before it is tried again. */
const HIDDEN_MS = 10_000
/** The picture each tile has on the screen since the last drawing: the same one is not sent again. */
let sent = new Map<string, string>()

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
  isBeginning = false
  art = undefined
  isDesk = false
  deskChangesAt = 0
  stage = undefined
  towers = []
  knownBuilt = undefined
  blindSince = undefined
  restless = new Set()
  slowAt = 0
  hiddenAt = undefined
  sent = new Map()
  resetMoments()
  resetChampionsState()
  resetStage()
}

/** Whether this terminal opens the picture files itself. */
export async function showsPictures($: EngineInterface): Promise<boolean> {
  const [term, tmux, ssh] = await Promise.all([$.env.get('TERM'), $.env.get('TMUX'), $.env.get('SSH_CONNECTION')])

  return hasPictures({ term, tmux, ssh })
}

/** The titles of the shows; without them the shows play all the same. */
async function readTitles($: EngineInterface): Promise<Pick<Art, 'titles'>> {
  try {
    const { base64 } = await $.fs.read(`${$.plugin.root}/${TITLES_FILE}`, { as: 'bytes' })
    const titles = parseTitles(decode(base64 ?? ''))
    if (titles !== undefined) return { titles }
    await logOnce($, 'the titles cannot be read', new Error(TITLES_FILE))
  } catch (error) {
    await logOnce($, 'could not read the titles', error)
  }

  return {}
}

/** Reads the painting's pixels; without them the pane shows the plain picture. */
export async function loadScene($: EngineInterface): Promise<void> {
  try {
    if (!(await showsPictures($))) return
    const [painting, cuts] = await Promise.all([SCENE_FILE, SPRITES_FILE].map(file => $.fs.read(`${$.plugin.root}/${file}`, { as: 'bytes' })))
    const scene = parseScene(decode(painting?.base64 ?? ''))
    const sprites = parseSprites(decode(cuts?.base64 ?? ''))
    const titles = await readTitles($)
    art = scene === undefined || sprites === undefined ? undefined : { scene, sprites, ...titles }
    if (art === undefined) await logOnce($, 'the painting has no pixels to paint on', new Error(SCENE_FILE))
    else $.ui.invalidate('ui.render')
  } catch (error) {
    await logOnce($, 'could not read the painting', error)
  }
}

/** The show that plays, if it can be painted on this stage. */
async function playing($: EngineInterface, painting: Art, on: Stage): Promise<Show | null> {
  const show = knownShow(await read($, showAtom))

  return show !== null && isShowReady(painting, on, show) ? show : null
}

/** All that stands in a picture of this size. */
async function stageOf($: EngineInterface, size: { columns: number; rows: number }, cell: CellPixels, lit: number): Promise<Stage> {
  towers = seatSessions(await read($, sessions), towers)
  const omen = await read($, omenAtom)
  const foe = await read($, foeAtom)
  const champions = await championsNow($)

  return { view: viewOf(size.columns, size.rows, cell), lit, towers, houses: housesOf((await read($, boardAtom))?.built ?? []), champions, omen: { ...omen, hasDragon: champions.some(c => c.seat === 'right') }, foe, isMoving: isMotionOn && !isStill }
}

/** Sets the stage for the desktop app, which is given what moves as SVG: the stage, the show that plays, and the windows to show lit. */
export async function setDeskStage($: EngineInterface, size: { columns: number; rows: number }, cell: CellPixels, lit: number, now: number): Promise<{ stage: Stage; show: Show | null; lit: number; changesAt: number }> {
  const next = await stageOf($, size, cell, lit)
  isDesk = true
  stage = next
  hiddenAt = undefined
  const show = next.isMoving ? knownShow(await read($, showAtom)) : null

  return { stage: next, show, ...litDuring(show, lit, now) }
}

/** The desktop app's painting is to be drawn again at the earliest of these times. */
export function redrawDeskAt(times: readonly number[]): void {
  const coming = times.filter(at => at > 0)
  deskChangesAt = coming.length === 0 ? 0 : Math.min(...coming)
}

/** Draws the desktop app's painting anew when a figure's blow, a storm or the like ends before the next pulse. */
async function redrawDesk($: EngineInterface): Promise<void> {
  const at = deskChangesAt
  const left = at - (await $.clock.now())
  if (at === 0 || left > PULSE_MS) return
  deskChangesAt = 0
  if (left > 0) await $.clock.sleep(left)
  $.ui.invalidate('ui.render')
}

/** Sets the stage for a picture of this size and paints its tiles as they are at `now`; undefined until the pixels are read. */
export async function setStage($: EngineInterface, size: { columns: number; rows: number }, cell: CellPixels, lit: number, now: number): Promise<Living | undefined> {
  if (art === undefined) return undefined
  const painting = art
  const next = await stageOf($, size, cell, lit)
  isDesk = false
  stage = next
  hiddenAt = undefined
  const show = await playing($, painting, next)
  const tiles = tilesOf(painting, next, show).map(t => ({ ...t, ...paintTile(painting, next, t, now, show) }))
  sent = new Map(tiles.map(t => [t.key, t.rgba]))

  return { stage: next, tiles }
}

/** The tiles to paint now: those of the show each time, the others at their own pace, and once more those that have just come to rest. */
function dueTiles(painting: Art, on: Stage, show: Show | null, now: number): Tile[] {
  const tiles = tilesOf(painting, on, show)
  const isSlowDue = now - slowAt >= FRAME_MS || now < slowAt
  const due = tiles.filter(t => (t.kind === 'show' || isSlowDue) && (isTileMoving(on, t, now) || restless.has(t.key)))
  if (isSlowDue) {
    slowAt = now
    restless = new Set(tiles.filter(t => t.kind !== 'show' && isTileMoving(on, t, now)).map(t => t.key))
  }

  return due
}

/** What became of a frame: `seen` = a picture arrived, `same` = all stay as they are, `refused` = there is no picture to paint on, `none` = nothing moves. */
type Frame = 'seen' | 'same' | 'refused' | 'none'

/** One frame of all that moves. */
async function drawFrame($: EngineInterface): Promise<Frame> {
  if (art === undefined || stage === undefined) return 'none'
  const show = await playing($, art, stage)
  const now = await $.clock.now()
  let frame = 'none' as Frame
  for (const tile of dueTiles(art, stage, show, now)) {
    const source = paintTile(art, stage, tile, now, show)
    if (sent.get(tile.key) === source.rgba) {
      if (frame === 'none') frame = 'same'
      continue
    }
    const drawn = await $.ui.blit({ requestId: PANE, key: tile.key, source })
    const isDrawn = !('deny' in drawn && drawn.deny !== undefined)
    if (isDrawn) sent.set(tile.key, source.rgba)
    if (isDrawn) hiddenAt = undefined
    frame = isDrawn || frame === 'seen' ? 'seen' : 'refused'
  }

  return frame
}

/** Nobody looks at a window without the focus: its lights rest. A terminal that does not tell counts as looked at. */
async function isWatched($: EngineInterface): Promise<boolean> {
  return (await read($, { plugin: 'engine', key: 'focus' } as const)) !== 'blurred'
}

/** Ends what is over: the show, a cleared storm, a beaten foe. */
async function endMoments($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  await settle($, now)
  await restChampions($, now)
  const show = knownShow(await read($, showAtom))
  if (show?.kind === 'pact' || show?.kind === 'rise') await changeInLight($, now - show.at)
  // an awakening whose picture is gone, as after a reload or in a pane of another size, is over too
  if (show === null || (now - show.at <= showLasts(show) && (isDesk || art === undefined || stage === undefined || isShowReady(art, stage, show)))) return
  if (show.kind === 'awaken') resetAwaken()
  let isEnded = false
  await update($, showAtom, last => {
    isEnded = last?.at === show.at

    return isEnded ? null : last
  })
  if (isEnded) await beginDue($)
}

/** Runs the lights, the sky and the shows until nothing moves or nobody looks. */
async function animate($: EngineInterface): Promise<void> {
  if (isRunning || isDesk || !isMotionOn || isStill) return
  isRunning = true
  try {
    for (let misses = 0; misses < MAX_MISSES && (await isWatched($)); ) {
      const show = knownShow(await read($, showAtom))
      const began = await $.clock.now()
      const frame = await drawFrame($)
      misses = frame === 'seen' || show !== null ? 0 : frame === 'same' ? misses : misses + 1
      if (misses === MAX_MISSES && frame === 'refused') hiddenAt = began
      const took = (await $.clock.now()) - began
      await endMoments($)
      // on a slow machine a frame rests as long as it was painted: the session keeps half of the time
      await $.clock.sleep(Math.max(took, (show === null ? FRAME_MS : show.kind === 'awaken' ? WHOLE_FRAME_MS : SHOW_FRAME_MS) - took))
    }
  } catch (error) {
    await logOnce($, 'the painting stopped moving', error)
  } finally {
    isRunning = false
  }
}

/** Makes the awakening's picture ready a little at a time. */
async function prepare($: EngineInterface, { from, to }: Due): Promise<void> {
  // the pane may not have been drawn again since the list changed: the foe and the sky are read anew
  const [omen, last, now] = [await read($, omenAtom), await read($, foeAtom), await $.clock.now()]
  // a beaten foe whose dragon fell first would be gone long before the picture is
  const foe = last !== null && last.done >= last.total && now - last.at > FOE_MS ? null : last
  if (stage !== undefined) poseAwaken({ ...stage, omen, foe, champions: await championsNow($) }, from, to)
  for (let isDone = false; !isDone && art !== undefined && stage !== undefined; ) {
    isDone = readyStep(art, stage, await $.clock.now())
    await $.clock.sleep(BREATH_MS)
  }
}

/** Takes the show whose turn it is and begins it; false when there is none, or nobody looks. */
async function beginNext($: EngineInterface): Promise<boolean> {
  if ((await read($, showAtom)) !== null || !(await isWatched($))) return false
  const due = takeShow(await $.clock.now())
  if (due === undefined) return false
  // the dragon falls first: the awakening would hide it
  if (due.kind === 'awaken' && ((await read($, bossAtom))?.fallsAt ?? 0) !== 0) {
    askShow(due)

    return false
  }
  if (due.kind === 'awaken' && !isDesk) {
    await prepare($, due)
    if (!(await isWatched($))) {
      askShow(due)

      return false
    }
  }
  if (due.title !== '') $.ui.toast(due.title)
  const now = await $.clock.now()
  // the pictures of the show are mounted with the next redraw: it starts after that
  await update($, showAtom, () => ({ kind: due.kind, at: now + SETTLE_MS, seed: Math.floor(now / 1000) % 1000, from: due.from, to: due.to }))

  return true
}

/** Plays the next show that is due, when none runs and somebody looks. */
async function beginDue($: EngineInterface): Promise<void> {
  if (!isMotionOn || isStill) {
    forgetShows()

    return standAsIs($)
  }
  if (isBeginning || (art === undefined && !isDesk) || stage === undefined) return
  // set before the first wait: calls overlap, and two shows taken at once would leave one unseen
  isBeginning = true
  try {
    if ((await beginNext($)) && !isDesk) void animate($)
  } finally {
    isBeginning = false
  }
}

/** Takes up the knight's news. A rise is taken only when it can play at once: from then on no other window can show it. */
async function tellKnight($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  if (stage === undefined || (art === undefined && !isDesk) || hiddenAt !== undefined) {
    blindSince ??= now
    if (now - blindSince >= BLIND_MS) await revealKnight($, now, false)

    return
  }
  blindSince = undefined
  if (isBeginning || (await read($, showAtom)) !== null) return
  // looked at again after the wait: another pulse may have begun the rise meanwhile
  if (!isBeginning && !isShowWaiting(['pact', 'rise'])) await endLostRise($)
  if (isShowWaiting()) return
  const news = await revealKnight($, now, isMotionOn && !isStill)
  if (news !== undefined) askShow(news)
}

/** Starts what should move and does not: the lights when the window is looked at again, the shows that waited for it. */
export async function pulse($: EngineInterface): Promise<void> {
  try {
    if (isDesk) void redrawDesk($)
    await endMoments($)
    if (!(await isWatched($))) return
    await tellKnight($)
    if (isDesk) return await beginDue($)
    if (stage === undefined || art === undefined || (hiddenAt !== undefined && (await $.clock.now()) - hiddenAt < HIDDEN_MS)) return
    await beginDue($)
    const [on, painting, now] = [stage, art, await $.clock.now()]
    const show = await playing($, painting, on)
    if (!isRunning && tilesOf(painting, on, show).some(t => isTileMoving(on, t, now) || restless.has(t.key))) void animate($)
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
  askShow({ kind: 'fireworks', from: 0, to: 0, title: `✦ Đã lên master: ${newest.title}`, foundAt: await $.clock.now() })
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

/** A press on the knight opens its tab, on a tower fills the prompt box, on a house opens its task or copies its link, on the sky fires the fireworks. */
async function pressZone($: EngineInterface, id: string): Promise<void> {
  if (id === KNIGHT_ID) return showView($, 'knight')
  if (id === DRAGON_ID) return
  const rows = await read($, sessions)
  const row = rows.find(r => towerId(r.sessionId) === id)
  if (row !== undefined) return fillTell($, row, rows)
  const board = await read($, boardAtom)
  const built = (board?.built ?? []).find(b => houseId(b.key) === id)
  if (built === undefined) {
    if (id !== '') return
    askShow({ kind: 'fireworks', from: 0, to: 0, title: '', foundAt: await $.clock.now() })

    return beginDue($)
  }
  if (board?.tasks.some(t => t.key === built.key) === true) return pressTask($, built.key, false, PANE)
  if (built.link === '') {
    $.ui.toast(`Không có link MR của: ${built.title}`)

    return
  }
  const { isCopied } = await $.ui.copy({ text: built.link, surface: isDesk ? 'desktop' : 'terminal' })
  $.ui.toast(isCopied ? `Đã copy link MR của: ${built.title}` : 'Không copy được')
}

const isTouch = (data: unknown): data is Touch => typeof data === 'object' && data !== null && typeof (data as Touch).x === 'number' && typeof (data as Touch).y === 'number'

/** The pointer did something over the painting. The state is written only when it comes to another thing, as each write redraws the pane. */
export async function touched($: EngineInterface, data: unknown): Promise<void> {
  if (!isTouch(data) || stage === undefined) return
  const wasStill = isStill
  isStill = data.isMotionReduced === true
  if (isDesk && wasStill !== isStill) $.ui.invalidate('ui.render')
  if (data.type === 'ready') return
  const id = data.type === 'leave' ? '' : zoneAt(stage, data.x, data.y)
  if ((await read($, hovered)) !== id) await update($, hovered, () => id)
  if (data.type === 'up' && data.button === 'left') await pressZone($, id)
}
