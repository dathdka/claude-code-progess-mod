import { expect, test } from 'claude-code/testing'

import { SCENE_H, SCENE_W, decode, encode, litPixels, paintPatch, parseScene, patchOver, toCells, toScene, viewOf } from './canvas'

const CELL = { width: 10, height: 22 }
const DARK = 768 + SCENE_W * SCENE_H

/** A scene of one colour (index 1) whose only lit step turns three pixels from the fifth on into index 2. */
function sceneBytes(): Uint8Array {
  const out = new Uint8Array(DARK + 4 + 5 + 3)
  out.set([10, 20, 30, 200, 100, 50], 3)
  out.fill(1, 768, DARK)
  out.set([1, 0, 0, 0, 5, 0, 0, 0, 3, 2, 2, 2], DARK)

  return out
}

test('the scene file gives the dark frame and what each window group changes', () => {
  const scene = parseScene(sceneBytes())
  if (scene === undefined) throw new Error('not read')
  expect(scene.steps.length).toBe(1)
  expect([...litPixels(scene, 0).slice(4, 9)]).toEqual([1, 1, 1, 1, 1])
  expect([...litPixels(scene, 1).slice(4, 9)]).toEqual([1, 2, 2, 2, 1])
  expect([...scene.dark.slice(4, 9)]).toEqual([1, 1, 1, 1, 1])
})

test('a scene file cut short is refused', () => {
  const whole = sceneBytes()
  for (const length of [0, 700, DARK - 1, DARK + 2, DARK + 6, whole.length - 1]) expect(parseScene(whole.slice(0, length))).toBeUndefined()
})

test('the painting keeps its shape in its box and a point goes there and back', () => {
  const view = viewOf(58, 11, CELL)
  expect(view.left).toBe(0)
  expect(Math.round(view.top * 1000)).toBe(5000)
  const { column, row } = toCells(view, 643, 166)
  const back = toScene(view, column, row)
  expect([Math.round(back.x), Math.round(back.y)]).toEqual([643, 166])
})

test('a patch is whole cells inside the box, or nothing beside it', () => {
  const view = viewOf(58, 11, CELL)
  expect(patchOver(view, -50, -50, 30, 30)).toEqual({ column: 0, row: 0, columns: 2, rows: 1 })
  expect(patchOver(view, SCENE_W + 20, 0, SCENE_W + 90, 50)).toBeUndefined()
})

test('a painted patch has the scene colour and is clear in the margin', () => {
  const scene = parseScene(sceneBytes())
  if (scene === undefined) throw new Error('not read')
  const out = paintPatch(scene, litPixels(scene, 0), viewOf(58, 11, CELL), { column: 0, row: 0, columns: 1, rows: 1 })
  expect([...out.slice(0, 4)]).toEqual([0, 0, 0, 0])
  expect([...out.slice(-4)]).toEqual([10, 20, 30, 255])
})

test('bytes survive the way to the terminal and back', () => {
  expect([...decode(encode(new Uint8Array([0, 255, 7])))]).toEqual([0, 255, 7])
})
