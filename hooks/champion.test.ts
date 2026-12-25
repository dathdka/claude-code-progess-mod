import { expect, test } from 'claude-code/testing'

import { nextBoss } from './boss'
import { encode, patchSize, viewOf } from './canvas'
import { BLOW_MS, BREATH_FRAME_MS, COMES_MS, FALLS_MS, championPatch, isFigure, paintChampion, parseFigure, poseAt, resetChampions } from './champion'
import type { Champion } from './champion'
import { fakeFigure } from './fakefigure'
import { IDLE_FRAMES } from './figures'

const VIEW = viewOf(58, 11, { width: 10, height: 22 })
const AT = 100_000
const knight = (more: Partial<Champion> = {}): Champion => ({ figure: fakeFigure('seraph-4'), seat: 'left', strikeAt: 0, comesAt: 0, fallsAt: 0, glow: [255, 200, 90], ...more })
const group = (key: string, done: number, total: number) => ({ key, name: key, done, total, isCurrent: false })

function painted(champion: Champion, now: number, isMoving = true): Uint8Array {
  const patch = championPatch(VIEW, champion)
  if (patch === undefined) throw new Error('no room')
  const { width, height } = patchSize(VIEW, patch)
  const out = new Uint8Array(width * height * 4)
  paintChampion(VIEW, patch, champion, now, isMoving, out)

  return out
}
const sum = (pixels: Uint8Array): number => pixels.reduce((a, b) => a + b, 0)

test('a file of another length is no figure', () => {
  expect(parseFigure('boss', new Uint8Array(10))).toBe(undefined)
  expect([isFigure('tree-4'), isFigure('tree-5'), isFigure('toString')]).toEqual([true, false, false])
})

test('a figure breathes, strikes once and breathes again; without motion it stands', () => {
  expect(poseAt(knight(), 0, true)).toEqual({ kind: 'idle', frame: 0 })
  expect(poseAt(knight(), BREATH_FRAME_MS * (IDLE_FRAMES + 2), true)).toEqual({ kind: 'idle', frame: 2 })
  expect(poseAt(knight({ strikeAt: AT }), AT, true)).toEqual({ kind: 'strike', frame: 0 })
  expect(poseAt(knight({ strikeAt: AT }), AT + BLOW_MS, true).kind).toBe('idle')
  expect(poseAt(knight({ strikeAt: AT }), AT + 10, false)).toEqual({ kind: 'idle', frame: 0 })
})

test('a dragon comes out of embers and goes into them', () => {
  const dragon = knight({ comesAt: AT })
  expect(poseAt(dragon, AT, true)).toEqual({ kind: 'fade', frame: 7 })
  expect(poseAt(dragon, AT + COMES_MS, true).kind).toBe('idle')
  const falling = knight({ fallsAt: AT })
  expect(poseAt(falling, AT, true).kind).toBe('strike')
  expect(poseAt(falling, AT + BLOW_MS, true)).toEqual({ kind: 'fade', frame: 0 })
  expect(poseAt(falling, AT + FALLS_MS, true).kind).toBe('gone')
  expect(poseAt(falling, AT, false).kind).toBe('gone')
})

test('a blow takes more room than standing, and a figure that is gone leaves the ground as it was', () => {
  resetChampions()
  const still = championPatch(VIEW, knight())
  const blow = championPatch(VIEW, knight({ strikeAt: AT }))
  expect((blow?.columns ?? 0) > (still?.columns ?? 0)).toBe(true)
  expect(sum(painted(knight(), 0)) > 0).toBe(true)
  expect(sum(painted(knight({ fallsAt: AT }), AT + FALLS_MS))).toBe(0)
})

test('the frames of a breath are not all the same', () => {
  resetChampions()
  expect(encode(painted(knight(), 0)) === encode(painted(knight(), BREATH_FRAME_MS))).toBe(false)
  expect(encode(painted(knight(), 0)) === encode(painted(knight(), BREATH_FRAME_MS * IDLE_FRAMES))).toBe(true)
})

test('the dragon lands on the last open phase, and on none that is short or alone', () => {
  expect(nextBoss(null, [group('a', 1, 2), group('b', 0, 3)], AT)).toBe(null)
  expect(nextBoss(null, [group('b', 0, 3)], AT)).toBe(null)
  expect(nextBoss(null, [group('a', 2, 2), group('b', 0, 1)], AT)).toBe(null)
  expect(nextBoss(null, [group('a', 2, 2), group('b', 0, 3)], AT)).toEqual({ key: 'b', done: 0, comesAt: AT, hitAt: 0, fallsAt: 0 })
})

test('it is hit by each task of its phase, falls with the last one and is gone after that', () => {
  const at = (done: number) => [group('a', 2, 2), group('b', done, 2)]
  const landed = nextBoss(null, at(0), AT)
  expect(nextBoss(landed, at(0), AT + 5)).toBe(landed)
  const hit = nextBoss(landed, at(1), AT + 10)
  expect([hit?.hitAt, hit?.fallsAt]).toEqual([AT + 10, 0])
  const fallen = nextBoss(hit, at(2), AT + 20)
  expect(fallen?.fallsAt).toBe(AT + 20)
  expect(nextBoss(fallen, at(2), AT + 20 + FALLS_MS - 1)).toBe(fallen)
  expect(nextBoss(fallen, at(2), AT + 20 + FALLS_MS)).toBe(null)
})

test('a phase that is gone takes its dragon along', () => {
  const landed = nextBoss(null, [group('a', 2, 2), group('b', 0, 2)], AT)
  expect(nextBoss(landed, [], AT + 1)).toBe(null)
})
