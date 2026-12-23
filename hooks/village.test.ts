import { expect, test } from 'claude-code/testing'

import type { Built } from '../types'
import { SCENE_H, SCENE_W, viewOf } from './canvas'
import { LOTS, houseZones, housesOf, villagePatch } from './village'

const built = (count: number): Built[] => Array.from({ length: count }, (_, i) => ({ key: `k${i}`, title: `T${i}`, at: 1000 + i, link: '' }))
const VIEW = viewOf(58, 11, { width: 10, height: 22 })

test('a house keeps its lot when later tasks land', () => {
  const few = housesOf(built(3))
  const many = housesOf([...built(9)].reverse())
  expect(many.slice(0, 3)).toEqual(few)
  expect(many.map(h => h.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
})

test('tasks past the last lot have no house', () => {
  expect(housesOf(built(LOTS.length + 5)).length).toBe(LOTS.length)
  expect(housesOf([])).toEqual([])
})

test('every lot is on the painting, on the strip that is painted anew, and under the pointer', () => {
  expect(LOTS.every(l => l.x > 0 && l.x < SCENE_W && l.y < SCENE_H)).toBe(true)
  const strip = villagePatch(VIEW)
  if (strip === undefined) throw new Error('no strip')
  for (const zone of houseZones(VIEW, housesOf(built(LOTS.length)))) {
    expect(zone.y0 >= strip.row).toBe(true)
    expect(zone.y1 <= strip.row + strip.rows).toBe(true)
  }
})
