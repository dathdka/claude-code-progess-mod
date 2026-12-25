import { expect, test } from 'claude-code/testing'

import type { Foe, Show, ShowKind } from '../types'
import { SCENE_H, SCENE_W, decode, toCells, viewOf } from './canvas'
import type { Champion } from './champion'
import { fakeFigure } from './fakefigure'
import { FIRE_CUTS, FIREWORK_SIZE, HOUSE_CUTS, WINDOW_CUTS } from './cuts'
import { showEnds, showOf } from './fireworks'
import { AWAKEN_MS, RAY_MS } from './show'
import { NO_OMEN } from './sky'
import { DRAGON_ID, FRAME_MS, KNIGHT_ID, MAX_TREE_BYTES, frameAt, isShowReady, isTileMoving, paintTile, poseAwaken, readyStep, resetStage, tilesOf, totalOf, zoneAt } from './stage'
import type { Art, Stage, Tile } from './stage'
import { FLICKER_FRAMES, SEATS } from './towers'
import { housesOf } from './village'

const lit = (cuts: typeof HOUSE_CUTS): Uint8Array[] => cuts.map(c => new Uint8Array(c.width * c.height * 4).fill(200))
const ART: Art = {
  scene: { palette: new Uint8Array(768).fill(80), dark: new Uint8Array(SCENE_W * SCENE_H), steps: [] },
  sprites: { houses: lit(HOUSE_CUTS), fires: lit(FIRE_CUTS), windows: lit(WINDOW_CUTS), firework: new Uint8Array(FIREWORK_SIZE ** 2).fill(90) },
}
/** The same with four window groups, two high and two low in the castle: squares of a light colour. */
const WINDOW = 24
const WINDOWS_AT = [[430, 130], [470, 150], [430, 250], [610, 260]] as const
const LIT: Art = {
  ...ART,
  scene: {
    palette: new Uint8Array(768).fill(80).fill(180, 3, 6),
    dark: new Uint8Array(SCENE_W * SCENE_H),
    steps: WINDOWS_AT.map(([x, y]) => ({ at: Array.from({ length: WINDOW }, (_, i) => (y + i) * SCENE_W + x), length: Array.from({ length: WINDOW }, () => WINDOW), pixels: new Uint8Array(WINDOW * WINDOW).fill(1) })),
  },
}
const HOUSES = housesOf([{ key: 'k', title: 'T', at: 1, link: '' }])
const stageOf = (columns = 58, rows = 11): Stage => ({
  view: viewOf(columns, rows, { width: 10, height: 22 }),
  lit: 0,
  towers: SEATS.map((_, seat) => ({ sessionId: `s${seat}`, seat, light: seat === 2 ? 'dark' as const : 'beacon' as const })),
  houses: HOUSES,
  omen: NO_OMEN,
  foe: null,
  champions: [],
  isMoving: true,
})
const show = (kind: ShowKind, seed = 0, at = 0): Show => ({ kind, at, seed, from: 0, to: 0 })
const FOE = { key: 'f', name: 'F', done: 1, total: 4, before: 0, at: 0 }
/** Both in a blow, when they take the most room. */
const FIGHT: Champion[] = [
  { figure: fakeFigure('seraph-4'), seat: 'left', strikeAt: 1, comesAt: 0, fallsAt: 0, glow: [255, 200, 90] },
  { figure: fakeFigure('boss'), seat: 'right', strikeAt: 1, comesAt: 0, fallsAt: 0, glow: null },
]
const STORM = { ...NO_OMEN, leaves: 3 as const, stormAt: 1 }

/** The tile of an awakening, with its picture made ready. */
function readyTile(art: Art, stage: Stage, from = 0, to = 0): Tile {
  poseAwaken(stage, from, to)
  while (!readyStep(art, stage, 0));
  const tile = tilesOf(art, stage, show('awaken'))[0]
  if (tile === undefined) throw new Error('no tile')

  return tile
}
/** The red of a tile's picture in the middle of a window. */
function windowOf(art: Art, stage: Stage, tile: Tile, window: number, now: number, on: Show | null): number {
  const { rgba, width } = paintTile(art, stage, tile, now, on)
  const [x, y] = WINDOWS_AT[window] ?? [0, 0]
  const { column, row } = toCells(stage.view, x + WINDOW / 2, y + WINDOW / 2)
  const { cellW, cellH } = stage.view

  return decode(rgba)[(Math.floor((row - tile.patch.row) * cellH) * width + Math.floor((column - tile.patch.column) * cellW)) * 4] ?? 0
}

test('a dark tower has no tile, and without houses there is no village', () => {
  const stage = stageOf()
  expect(tilesOf(ART, stage, null).map(t => t.key)).toEqual(['village', ...[0, 1, 3, 4, 5, 6, 7, 8].map(i => `light-${i}`)])
  expect(tilesOf(ART, { ...stage, houses: [], towers: [] }, null).length).toBe(0)
  expect(tilesOf(ART, { ...stage, houses: [], towers: [] }, show('fireworks')).length).toBe(4)
})

test('all tiles together stay under what one drawing may hold, whatever the size of pane and cell', () => {
  resetStage()
  for (const cell of [{ width: 7, height: 15 }, { width: 10, height: 22 }, { width: 11, height: 25 }, { width: 13, height: 29 }, { width: 14, height: 30 }, { width: 19, height: 41 }, { width: 20, height: 44 }, { width: 23, height: 50 }, { width: 25, height: 55 }, { width: 28, height: 60 }, { width: 30, height: 65 }, { width: 31, height: 66 }]) {
    for (const columns of [30, 58, 80, 96]) {
      const rows = Math.round((columns * cell.width) / 2.5 / cell.height)
      const stage: Stage = { ...stageOf(), view: viewOf(columns, rows, cell), omen: { ...STORM, hasDragon: true }, foe: FOE, champions: FIGHT }
      for (const kind of ['ray', 'felled', 'fireworks', 'pact', 'rise'] as const) {
        expect(totalOf(stage.view, tilesOf(ART, stage, show(kind))) <= MAX_TREE_BYTES).toBe(true)
      }
      const [whole, ...others] = tilesOf(ART, stage, show('awaken'))
      if (whole === undefined) throw new Error('no tile')
      expect(others).toEqual([])
      expect(totalOf(stage.view, [whole]) <= MAX_TREE_BYTES).toBe(true)
    }
  }
})

test('on a pane too large for all the pixels the picture is coarser and still whole', () => {
  resetStage()
  const stage: Stage = { ...stageOf(), view: viewOf(96, 17, { width: 13, height: 29 }) }
  const whole = readyTile(ART, stage)
  const { rgba, width, height } = paintTile(ART, stage, whole, 2000, show('awaken'))
  expect([width, height]).toEqual([624, 247])
  expect(decode(rgba).length).toBe(width * height * 4)
})

test('the awakening leaves no line clear between rows of cells of a broken height', () => {
  resetStage()
  const cell = { width: 30, height: 65 }
  const stage: Stage = { ...stageOf(), view: viewOf(80, 15, cell) }
  const { rgba, width, height } = paintTile(ART, stage, readyTile(ART, stage), 2000, show('awaken'))
  const pixels = decode(rgba)
  const middle = Array.from({ length: height }, (_, y) => pixels[(y * width + (width >> 1)) * 4 + 3])
  const [first, last] = [middle.findIndex(a => a !== 0), middle.findLastIndex(a => a !== 0)]
  expect(last - first).toBeGreaterThan(height / 2)
  expect(middle.slice(first, last + 1).filter(a => a === 0).length).toBe(0)
})

test('tiles that overlap show the same pixels', () => {
  resetStage()
  const stage = stageOf()
  const [a, b] = ['light-0', 'light-1'].map(key => tilesOf(ART, stage, null).find(t => t.key === key))
  if (a === undefined || b === undefined) throw new Error('no tiles')
  const column = b.patch.column
  const row = Math.max(a.patch.row, b.patch.row)
  expect(column < a.patch.column + a.patch.columns && row < a.patch.row + a.patch.rows).toBe(true)
  const pixel = (tile: typeof a) => {
    const { rgba, width } = paintTile(ART, stage, tile, 0, null)
    const at = ((row - tile.patch.row) * 22 * width + (column - tile.patch.column) * 10) * 4

    return [...decode(rgba).slice(at, at + 4)]
  }
  expect(pixel(a)).toEqual(pixel(b))
})

test('a light repeats after its frames and fireworks move on', () => {
  resetStage()
  const stage = stageOf()
  const light = tilesOf(ART, stage, null).find(t => t.key === 'light-0')
  const bursts = showOf(1)
  const fired = show('fireworks', 1)
  const burst = tilesOf(ART, stage, fired).find(t => t.key === 'burst-0')
  if (light === undefined || burst === undefined) throw new Error('no tiles')
  const at = (ms: number) => paintTile(ART, stage, light, ms, null).rgba
  expect(at(0)).toBe(at(FRAME_MS * FLICKER_FRAMES))
  expect(at(0)).not.toBe(at(FRAME_MS * 3))
  expect(frameAt(FRAME_MS * FLICKER_FRAMES + 1)).toBe(0)
  expect(paintTile(ART, stage, burst, 600, fired).rgba).not.toBe(paintTile(ART, stage, burst, 900, fired).rgba)
  expect(showEnds(bursts) > 2500 && showEnds(bursts) < 4000).toBe(true)
})

test('the pointer finds the tower or the house under it, and nothing in the sky', () => {
  const stage = stageOf()
  const seat = SEATS[1]
  const lot = HOUSES[0]?.lot
  if (seat === undefined || lot === undefined) throw new Error('nothing stands')
  const tower = toCells(stage.view, seat.x, seat.y + 40)
  const house = toCells(stage.view, lot.x + lot.width / 2, lot.y + lot.height / 2)
  expect(zoneAt(stage, tower.column, tower.row)).toBe('tower:s1')
  expect(zoneAt(stage, house.column, house.row)).toBe('house:k')
  expect(zoneAt(stage, 1, 1)).toBe('')
})

test('a quiet day has no tile for the sky or the foe, and a storm that has rained out stands still', () => {
  const stage = { ...stageOf(), towers: [], houses: [] }
  expect(tilesOf(ART, stage, null)).toEqual([])
  const stormy: Stage = { ...stage, omen: { ...NO_OMEN, stormAt: 1000 }, foe: FOE }
  const moving = (now: number, on = stormy) => tilesOf(ART, on, null).filter(t => isTileMoving(on, t, now)).map(t => t.key)
  expect(moving(1200)).toEqual(['sky-0', 'sky-1', 'foe'])
  expect(moving(60_000)).toEqual([])
  expect(moving(1200, { ...stormy, isMoving: false })).toEqual([])
  // without motion the leaves have no tile, the clouds keep theirs
  expect(tilesOf(ART, { ...stage, omen: { ...NO_OMEN, leaves: 2 }, isMoving: false }, null)).toEqual([])
  expect(tilesOf(ART, { ...stormy, isMoving: false }, null).length).toBe(3)
})

test('where a light and a stormy sky overlap both tiles show the same, and the light goes on changing with it', () => {
  resetStage()
  // the storm falls into the light's tile: it must not be one kept from before
  const stage: Stage = { ...stageOf(), omen: { ...NO_OMEN, stormAt: 1 } }
  const sky = tilesOf(ART, stage, null).find(t => t.key === 'sky-0')
  const light = tilesOf(ART, stage, null).find(t => t.key === 'light-8')
  if (sky === undefined || light === undefined) throw new Error('no tiles')
  const column = Math.max(sky.patch.column, light.patch.column)
  const row = Math.max(sky.patch.row, light.patch.row)
  expect(column < sky.patch.column + sky.patch.columns && row < sky.patch.row + sky.patch.rows).toBe(true)
  const pixels = (tile: typeof sky) => {
    const { rgba, width } = paintTile(ART, stage, tile, 5000, null)
    const at = ((row - tile.patch.row) * 22 * width + (column - tile.patch.column) * 10) * 4

    return [...decode(rgba).slice(at, at + 40)]
  }
  expect(pixels(sky)).toEqual(pixels(light))
})

test('a finished awakening leaves the painting as it is without it', () => {
  resetStage()
  const stage: Stage = { ...stageOf(30, 6), lit: 4, isMoving: false }
  const awaken = show('awaken')
  const whole = readyTile(LIT, stage, 0, 4)
  const plain = paintTile(LIT, stage, { ...whole, key: 'plain', kind: 'foe' }, 0, null).rgba
  expect(paintTile(LIT, stage, whole, 2000, awaken).rgba).not.toBe(plain)
  expect(paintTile(LIT, stage, whole, AWAKEN_MS, awaken).rgba).toBe(plain)
})

test('the windows of an awakening light when the wave has passed them, the near ones first', () => {
  resetStage()
  const stage: Stage = { ...stageOf(), towers: [], houses: [], lit: 4 }
  const whole = readyTile(LIT, stage, 0, 4)
  const at = (window: number, ms: number) => windowOf(LIT, stage, whole, window, ms, show('awaken'))
  expect([0, 1, 2, 3].map(w => at(w, 0))).toEqual([80, 80, 80, 80])
  expect([0, 1, 2, 3].map(w => at(w, AWAKEN_MS))).toEqual([180, 180, 180, 180])
  const lightsAt = (window: number) => Array.from({ length: 60 }, (_, i) => i * 50).find(ms => at(window, ms) >= 180) ?? -1
  expect(lightsAt(1) > 400 && lightsAt(1) < lightsAt(2)).toBe(true)
})

test('what changes while the picture is made does not mix into it', () => {
  resetStage()
  const stage: Stage = { ...stageOf(), towers: [], houses: [], lit: 4 }
  const calm = paintTile(LIT, stage, readyTile(LIT, stage, 0, 4), 900, show('awaken')).rgba
  resetStage()
  // the list's redraw comes late, and a storm and a fire begin half way
  poseAwaken({ ...stage, lit: 0 }, 0, 4)
  for (let i = 0; i < 5; i += 1) readyStep(LIT, { ...stage, lit: 0 }, 0)
  const later: Stage = { ...stage, towers: stageOf().towers, omen: STORM, foe: FOE }
  while (!readyStep(LIT, later, 0));
  const tile = tilesOf(LIT, stage, show('awaken'))[0]
  if (tile === undefined) throw new Error('no tile')
  expect(paintTile(LIT, stage, tile, 900, show('awaken')).rgba).toBe(calm)
})

test('in a pane of another size the picture begins anew, and is not ready until it is whole', () => {
  resetStage()
  const [small, large] = [stageOf(30, 6), stageOf(58, 11)]
  poseAwaken(small, 0, 0)
  for (let i = 0; i < 4; i += 1) expect(readyStep(ART, small, 0)).toBe(false)
  let steps = 1
  while (!readyStep(ART, large, 0)) steps += 1
  expect(steps).toBe(11)
  expect([isShowReady(ART, large, show('awaken')), isShowReady(ART, small, show('awaken')), isShowReady(ART, small, show('ray'))]).toEqual([true, false, true])
})

test('a ray finds its window dark and leaves it lit', () => {
  resetStage()
  const stage: Stage = { ...stageOf(), towers: [], houses: [], lit: 1 }
  const ray: Show = { ...show('ray'), from: 0, to: 1 }
  const tile = tilesOf(LIT, stage, ray).find(t => t.key === 'ray')
  if (tile === undefined) throw new Error('no tile')
  expect(windowOf(LIT, stage, tile, 0, -100, ray)).toBe(80)
  expect(windowOf(LIT, stage, tile, 0, RAY_MS, ray)).toBe(180)
})

test('the knight and the dragon have a tile each, and the pointer finds them', () => {
  const stage: Stage = { ...stageOf(), champions: FIGHT }
  const keys = tilesOf(ART, stage, null).map(t => t.key)
  expect(keys.filter(k => k.startsWith('champion'))).toEqual(['champion-left-blow', 'champion-right-blow'])
  // the wider tile of a blow has a key of its own, so its picture is never squeezed into the one that stands there
  expect(tilesOf(ART, { ...stage, champions: FIGHT.map(c => ({ ...c, strikeAt: 0 })) }, null).map(t => t.key).filter(k => k.startsWith('champion'))).toEqual(['champion-left', 'champion-right'])
  const knight = toCells(stage.view, 112, 330)
  const dragon = toCells(stage.view, 890, 330)
  expect(zoneAt(stage, knight.column, knight.row)).toBe(KNIGHT_ID)
  expect(zoneAt(stage, dragon.column, dragon.row)).toBe(DRAGON_ID)
})

test('where the tile of a figure overlaps the one of the sky both show the same pixels', () => {
  resetStage()
  const stage: Stage = { ...stageOf(), omen: { ...STORM, hasDragon: true }, champions: FIGHT.map(c => ({ ...c, strikeAt: 0 })) }
  const tiles = tilesOf(ART, stage, null)
  const figure = tiles.find(t => t.key === 'champion-left')
  const sky = tiles.find(t => t.key === 'sky-0')
  if (figure === undefined || sky === undefined) throw new Error('no tiles')
  const column = Math.max(figure.patch.column, sky.patch.column) + 1
  const row = Math.max(figure.patch.row, sky.patch.row)
  expect(column < Math.min(figure.patch.column + figure.patch.columns, sky.patch.column + sky.patch.columns)).toBe(true)
  expect(row < Math.min(figure.patch.row + figure.patch.rows, sky.patch.row + sky.patch.rows)).toBe(true)
  const pixel = (tile: Tile) => {
    const { rgba, width } = paintTile(ART, stage, tile, 1000, null)
    const cellW = width / tile.patch.columns
    const at = (Math.floor((row - tile.patch.row) * cellW * 2.2) * width + Math.floor((column - tile.patch.column) * cellW)) * 4

    return [...decode(rgba).slice(at, at + 4)]
  }
  expect(pixel(figure)).toEqual(pixel(sky))
})

test('beside a bar at rest the dragon keeps its pictures, and shows what the foe has lost since', () => {
  resetStage()
  const boss = FIGHT.map(c => ({ ...c, strikeAt: 0 })).slice(1)
  const at = (foe: Foe, now: number): string => {
    const stage: Stage = { ...stageOf(), champions: boss, foe }
    const tile = tilesOf(ART, stage, null).find(t => t.key === 'champion-right')
    if (tile === undefined) throw new Error('no tile')

    return paintTile(ART, stage, tile, now, null).rgba
  }
  const full = { ...FOE, done: 0, total: 1 }
  const beaten = { ...FOE, done: 1, total: 1 }
  expect(at(full, 24_000)).toBe(at(full, 48_000))
  expect(at(beaten, 48_000)).toBe(paintedAnew(at, beaten, 48_000))
})

/** The same picture made with nothing kept. */
function paintedAnew(at: (foe: Foe, now: number) => string, foe: Foe, now: number): string {
  resetStage()

  return at(foe, now)
}
