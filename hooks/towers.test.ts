import { expect, test } from 'claude-code/testing'

import type { SessionRow } from '../types'
import { SCENE_H, SCENE_W, viewOf } from './canvas'
import { FIRE_CUTS, FIREWORK_SIZE, HOUSE_CUTS, WINDOW_CUTS } from './cuts'
import { parseSprites } from './sprites'
import { FLICKER_FRAMES, SEATS, lightPatch, paintLight, seatSessions, towerZones } from './towers'

const row = (sessionId: string, state: SessionRow['state'], startedAt = 1): SessionRow => ({ sessionId, name: sessionId, status: '', state, statusSince: 0, startedAt, hasProgress: true, done: 0, total: 0, current: '', account: '', waitKind: '', waitSince: 0, waitFor: '' })
const VIEW = viewOf(58, 11, { width: 10, height: 22 })
/** Pictures with an edge in them, so that a flame that moves can be told from one that does not. */
const SPRITES = parseSprites(new Uint8Array([...HOUSE_CUTS, ...FIRE_CUTS, ...WINDOW_CUTS].reduce((sum, c) => sum + c.width * c.height * 4, FIREWORK_SIZE ** 2)).map((_, i) => (i % 7) * 30))

test('a session keeps its tower while others come and go', () => {
  const first = seatSessions([row('a', 'busy', 1), row('b', 'busy', 2), row('c', 'other', 3)], [])
  const seatOf = (id: string) => first.find(t => t.sessionId === id)?.seat
  const later = seatSessions([row('c', 'waiting', 3), row('d', 'waiting', 4), row('b', 'busy', 2)], first)

  expect(later.find(t => t.sessionId === 'b')?.seat).toBe(seatOf('b'))
  expect(later.find(t => t.sessionId === 'c')?.seat).toBe(seatOf('c'))
  expect(later.find(t => t.sessionId === 'd')?.seat).toBe(seatOf('a'))
  expect(later.find(t => t.sessionId === 'c')?.light).toBe('beacon')
})

test('with more sessions than towers those that wait get one', () => {
  const resting = Array.from({ length: SEATS.length }, (_, i) => row(`r${i}`, 'other', i))
  const towers = seatSessions([...resting, row('w', 'waiting', 99)], seatSessions(resting, []))

  expect(towers.length).toBe(SEATS.length)
  expect(towers.some(t => t.sessionId === 'w' && t.light === 'beacon')).toBe(true)
  expect(new Set(towers.map(t => t.seat)).size).toBe(SEATS.length)
})

test('only a waiting session burns: a resting one paints nothing and its tower still answers the pointer', () => {
  const [tower] = seatSessions([row('a', 'other')], [])
  if (tower === undefined) throw new Error('no tower')
  expect(tower.light).toBe('dark')
  expect(lightPatch(VIEW, tower)).toBeUndefined()
  expect(towerZones(VIEW, [tower]).map(z => z.id)).toEqual(['tower:a'])
})

test('a flicker ends where it began and moves in between', () => {
  if (SPRITES === undefined) throw new Error('no pictures')
  for (const [seat, light] of [[0, 'beacon'], [4, 'beacon'], [0, 'windows']] as const) {
    const tower = { sessionId: 'a', seat, light }
    const patch = lightPatch(VIEW, tower)
    if (patch === undefined) throw new Error('no patch')
    const paint = (frame: number) => {
      const out = new Uint8Array(patch.columns * 10 * patch.rows * 22 * 4).fill(90)
      paintLight(VIEW, patch, tower, frame, SPRITES, out)

      return out.join()
    }
    expect(paint(FLICKER_FRAMES)).toBe(paint(0))
    expect(paint(3)).not.toBe(paint(0))
  }
})

test('every light stays inside the picture', () => {
  for (const [columns, rows] of [[58, 11], [96, 17], [30, 6]] as const) {
    const view = viewOf(columns, rows, { width: 10, height: 22 })
    for (let seat = 0; seat < SEATS.length; seat += 1) {
      for (const light of ['beacon', 'windows'] as const) {
        const patch = lightPatch(view, { sessionId: 'a', seat, light })
        expect(patch !== undefined && patch.column >= 0 && patch.row >= 0 && patch.column + patch.columns <= columns && patch.row + patch.rows <= rows).toBe(true)
      }
    }
  }
  expect(SEATS.every(s => s.x < SCENE_W && s.y < SCENE_H)).toBe(true)
})
