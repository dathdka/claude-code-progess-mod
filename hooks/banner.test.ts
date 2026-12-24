import { expect, test } from 'claude-code/testing'

import { BAND, TITLES, bandPatch, bannerOf, paintBanner, parseTitles } from './banner'
import { viewOf } from './canvas'

const one = [4, 0, 3, 0, ...Array.from({ length: 12 }, () => 255)]
const FILE = new Uint8Array(TITLES.flatMap(() => one))

test('the titles are read as the generator writes them, and nothing else is', () => {
  expect(parseTitles(FILE)?.map(t => [t.width, t.height, t.light.length])).toEqual(TITLES.map(() => [4, 3, 12]))
  for (const bad of [new Uint8Array(0), FILE.subarray(0, 16), FILE.subarray(0, 25), new Uint8Array([...FILE, 1])]) expect(parseTitles(bad)).toBe(undefined)
})

test('a title darkens its band and lights its letters, and is gone at both ends of its time', () => {
  const view = viewOf(96, 17, { width: 10, height: 22 })
  const patch = bandPatch(view)
  const title = { width: 200, height: 40, light: new Uint8Array(8000).fill(255) }
  if (patch === undefined) throw new Error('no band')
  const width = patch.columns * 10
  const painted = (share: number) => {
    const out = new Uint8Array(width * patch.rows * 22 * 4).map((_, i) => (i % 4 === 3 ? 255 : 100))
    paintBanner(bannerOf(view, patch, title), share, out)
    const row = Math.round(view.top + BAND.y * view.scale) - patch.row * 22

    return [out[(row * width + width / 2) * 4]!, out[(row * width + 40) * 4]!]
  }
  expect(painted(0)).toEqual([100, 100])
  expect(painted(1)).toEqual([100, 100])
  const [letter, beside] = painted(0.5)
  expect(letter! > 200).toBe(true)
  expect(beside! < 50).toBe(true)
})
