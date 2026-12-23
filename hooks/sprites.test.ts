import { expect, test } from 'claude-code/testing'

import { SCENE_H, SCENE_W, viewOf } from './canvas'
import { FIRE_CUTS, FIREWORK_SIZE, HOUSE_CUTS, WINDOW_CUTS } from './cuts'
import { layCut, parseSprites, shineFirework } from './sprites'

const CUTS = [...HOUSE_CUTS, ...FIRE_CUTS, ...WINDOW_CUTS]
const LENGTH = CUTS.reduce((sum, c) => sum + c.width * c.height * 4, FIREWORK_SIZE * FIREWORK_SIZE)
/** One pixel of the scene is one of the terminal. */
const VIEW = viewOf(104, 26, { width: 10, height: 16 })
const PATCH = { column: 0, row: 0, columns: 2, rows: 2 }
const ground = (): Uint8Array => new Uint8Array(20 * 32 * 4).fill(255).map((_, i) => (i % 4 === 3 ? 255 : 10))
const pixel = (out: Uint8Array, x: number, y: number): number[] => [...out.slice((y * 20 + x) * 4, (y * 20 + x) * 4 + 3)]

test('the file gives every picture its own bytes, and one of another length is refused', () => {
  const bytes = new Uint8Array(LENGTH)
  bytes[0] = 7
  bytes[LENGTH - 1] = 9
  const sprites = parseSprites(bytes)
  if (sprites === undefined) throw new Error('not read')
  expect([sprites.houses.length, sprites.fires.length, sprites.windows.length]).toEqual([HOUSE_CUTS.length, FIRE_CUTS.length, WINDOW_CUTS.length])
  expect(sprites.houses[0]?.[0]).toBe(7)
  expect(sprites.firework.at(-1)).toBe(9)
  for (const length of [0, LENGTH - 1, LENGTH + 1]) expect(parseSprites(new Uint8Array(length))).toBeUndefined()
})

test('every picture lies inside the painting', () => {
  for (const c of CUTS) expect(c.x >= 0 && c.y >= 0 && c.x + c.width <= SCENE_W && c.y + c.height <= SCENE_H).toBe(true)
})

test('a picture covers what it is laid over, and nothing beside it', () => {
  const red = new Uint8Array(4 * 4 * 4).map((_, i) => (i % 4 === 0 || i % 4 === 3 ? 200 : 0)).map((v, i) => (i % 4 === 3 ? 255 : v))
  const out = ground()
  layCut(VIEW, PATCH, { x: 4, y: 6, width: 4, height: 4 }, red, out)
  expect(pixel(out, 5, 7)).toEqual([200, 0, 0])
  expect(pixel(out, 2, 7)).toEqual([10, 10, 10])
  const half = ground()
  layCut(VIEW, PATCH, { x: 4, y: 6, width: 4, height: 4 }, red, half, { amount: 0.5 })
  expect(pixel(half, 5, 7)).toEqual([105, 5, 5])
})

test('a bent picture may reach above its top', () => {
  const white = new Uint8Array(4 * 4 * 4).fill(255)
  const out = ground()
  layCut(VIEW, PATCH, { x: 4, y: 8, width: 4, height: 4 }, white, out, { headroom: 4, bend: (x, y) => [x, (y + 4) / 2] })
  expect(pixel(out, 5, 5)).toEqual([255, 255, 255])
})

test('the firework adds light in its colour, within its reach', () => {
  const out = ground()
  shineFirework(VIEW, PATCH, { x: 10, y: 16 }, 6, new Uint8Array(FIREWORK_SIZE * FIREWORK_SIZE).fill(128), [200, 100, 0], 1, out)
  const [r = 0, g = 0] = pixel(out, 10, 16)
  expect(r > g && g > 10).toBe(true)
  expect(pixel(out, 1, 16)).toEqual([10, 10, 10])
})
