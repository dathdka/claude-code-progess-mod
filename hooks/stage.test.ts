import { expect, test } from 'claude-code/testing'

import { SCENE_H, SCENE_W, decode, toCells, viewOf } from './canvas'
import { FIRE_CUTS, FIREWORK_SIZE, HOUSE_CUTS, WINDOW_CUTS } from './cuts'
import { showEnds, showOf } from './fireworks'
import { FRAME_MS, frameAt, paintTile, resetStage, tilesOf, zoneAt } from './stage'
import type { Art, Stage } from './stage'
import { FLICKER_FRAMES, SEATS } from './towers'
import { housesOf } from './village'

const MAX_TREE_BYTES = 2 * 1024 * 1024
const lit = (cuts: typeof HOUSE_CUTS): Uint8Array[] => cuts.map(c => new Uint8Array(c.width * c.height * 4).fill(200))
const ART: Art = {
  scene: { palette: new Uint8Array(768).fill(80), dark: new Uint8Array(SCENE_W * SCENE_H), steps: [] },
  sprites: { houses: lit(HOUSE_CUTS), fires: lit(FIRE_CUTS), windows: lit(WINDOW_CUTS), firework: new Uint8Array(FIREWORK_SIZE ** 2).fill(90) },
}
const HOUSES = housesOf([{ key: 'k', title: 'T', at: 1, link: '' }])
const stageOf = (columns = 58, rows = 11): Stage => ({
  view: viewOf(columns, rows, { width: 10, height: 22 }),
  lit: 0,
  towers: SEATS.map((_, seat) => ({ sessionId: `s${seat}`, seat, light: seat === 2 ? 'dark' as const : 'beacon' as const })),
  houses: HOUSES,
})

test('a dark tower has no tile, and without houses there is no village', () => {
  const stage = stageOf()
  expect(tilesOf(stage, []).map(t => t.key)).toEqual(['village', ...[0, 1, 3, 4, 5, 6, 7, 8].map(i => `light-${i}`)])
  expect(tilesOf({ ...stage, houses: [], towers: [] }, []).length).toBe(0)
  expect(tilesOf({ ...stage, houses: [], towers: [] }, showOf(0)).length).toBe(4)
})

test('all tiles together stay under what one drawing may hold, whatever the size of pane and cell', () => {
  for (const cell of [{ width: 7, height: 15 }, { width: 10, height: 22 }, { width: 14, height: 30 }, { width: 20, height: 44 }]) {
    for (const columns of [30, 58, 80, 96]) {
      const rows = Math.round((columns * cell.width) / 2.5 / cell.height)
      const stage = { ...stageOf(), view: viewOf(columns, rows, cell) }
      const bytes = tilesOf(stage, showOf(0)).reduce((sum, t) => sum + t.patch.columns * stage.view.cellW * t.patch.rows * stage.view.cellH * 4, 0)
      expect(bytes < MAX_TREE_BYTES).toBe(true)
    }
  }
})

test('tiles that overlap show the same pixels', () => {
  resetStage()
  const stage = stageOf()
  const [a, b] = ['light-0', 'light-1'].map(key => tilesOf(stage, []).find(t => t.key === key))
  if (a === undefined || b === undefined) throw new Error('no tiles')
  const column = b.patch.column
  const row = Math.max(a.patch.row, b.patch.row)
  expect(column < a.patch.column + a.patch.columns && row < a.patch.row + a.patch.rows).toBe(true)
  const pixel = (tile: typeof a) => {
    const { rgba, width } = paintTile(ART, stage, tile, 0, [], 0)
    const at = ((row - tile.patch.row) * 22 * width + (column - tile.patch.column) * 10) * 4

    return [...decode(rgba).slice(at, at + 4)]
  }
  expect(pixel(a)).toEqual(pixel(b))
})

test('a light repeats after its frames and fireworks move on', () => {
  resetStage()
  const stage = stageOf()
  const light = tilesOf(stage, []).find(t => t.key === 'light-0')
  const bursts = showOf(1)
  const burst = tilesOf(stage, bursts).find(t => t.key === 'burst-0')
  if (light === undefined || burst === undefined) throw new Error('no tiles')
  const at = (ms: number) => paintTile(ART, stage, light, ms, [], 0).rgba
  expect(at(0)).toBe(at(FRAME_MS * FLICKER_FRAMES))
  expect(at(0)).not.toBe(at(FRAME_MS * 3))
  expect(frameAt(FRAME_MS * FLICKER_FRAMES + 1)).toBe(0)
  expect(paintTile(ART, stage, burst, 0, bursts, 600).rgba).not.toBe(paintTile(ART, stage, burst, 0, bursts, 900).rgba)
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
