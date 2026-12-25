import { expect, test } from 'claude-code/testing'

import type { Show, ShowKind } from '../types'
import { SCENE_H, SCENE_W, viewOf } from './canvas'
import { BLOW_MS, COMES_MS, FALLS_MS } from './champion'
import type { Champion } from './champion'
import { FIRE_CUTS, HOUSE_CUTS, WINDOW_CUTS } from './cuts'
import { areaOf } from './deskfigures'
import { doingOf, layersOf, litDuring } from './deskmotion'
import type { DeskPictures } from './deskmotion'
import { fakeFigure } from './fakefigure'
import { FOE_MS } from './foe'
import { ARRIVES_MS } from './ray'
import { NO_OMEN, RAINS_MS } from './sky'
import type { Stage } from './stage'
import { SEATS } from './towers'
import { housesOf } from './village'

const NOW = 1_700_000_000_000
/** What an Svg takes at most. */
const MAX_SOURCE = 131_072
/** About what the largest sheet of assets/desk weighs. */
const SHEET = 'A'.repeat(122_700)
const PICTURES: DeskPictures = {
  sheets: {},
  houses: HOUSE_CUTS.map(cut => ({ ...cut, webp: 'house' })),
  fires: FIRE_CUTS.map(cut => ({ ...cut, webp: 'fire' })),
  windows: WINDOW_CUTS.map(cut => ({ ...cut, webp: 'window' })),
  bursts: ['one', 'two', 'three', 'four'],
  titles: Array.from({ length: 4 }, () => ({ webp: 'title', width: 600, height: 90 })),
  targets: Array.from({ length: 16 }, (_, i) => ({ x: 300 + i * 20, y: 200 })),
}
const KINDS: readonly ShowKind[] = ['ray', 'felled', 'awaken', 'pact', 'rise', 'fireworks']

const champion = (more: Partial<Champion> = {}): Champion => ({ figure: fakeFigure('boss'), seat: 'right', strikeAt: 0, comesAt: 0, fallsAt: 0, glow: null, ...more })
const stage = (more: Partial<Stage> = {}): Stage => ({
  view: viewOf(100, 20, { width: 43, height: 100 }),
  lit: 8,
  towers: SEATS.map((_, seat) => ({ sessionId: `s${seat}`, seat, light: seat === 2 ? ('dark' as const) : seat % 2 === 0 ? ('beacon' as const) : ('windows' as const) })),
  houses: housesOf([{ key: 'k', title: 'T', at: 1, link: '' }]),
  omen: NO_OMEN,
  foe: null,
  champions: [champion()],
  isMoving: true,
  ...more,
})
const show = (kind: ShowKind): Show => ({ kind, at: NOW + 200, seed: 3, from: 5, to: 8 })
const layers = (on: Stage, now = NOW, playing: Show | null = null) => layersOf(on, playing, PICTURES, now, () => [SHEET, SHEET])
const slots = (on: Stage, now = NOW, playing: Show | null = null) => layers(on, now, playing).layers.map(l => l.slot)

test('every layer fits into an Svg, whatever happens at once', () => {
  const on = stage({ foe: { key: 'a', name: 'A', done: 2, total: 5, before: 1, at: NOW }, omen: { leaves: 3, isEmber: true, stormAt: NOW, clearedAt: 0 } })
  for (const kind of KINDS) {
    const made = layers(on, NOW, show(kind)).layers.map(l => ({ slot: l.slot, source: l.make(NOW) }))
    expect(made.map(m => m.slot)).toEqual(['village', 'storm', 'leaves', 'lights', 'dragon-0', 'dragon-1', 'foe', 'show'])
    for (const { source } of made) {
      expect(source.length <= MAX_SOURCE).toBe(true)
      expect(source.startsWith('<svg') && source.endsWith('</svg>')).toBe(true)
      expect(/NaN|undefined|Infinity/.test(source)).toBe(false)
    }
  }
})

test('a layer keeps its name while the same goes on, so that its animations are not begun again', () => {
  const on = stage({ omen: { leaves: 2, isEmber: false, stormAt: NOW, clearedAt: 0 }, champions: [champion({ strikeAt: NOW })] })
  const names = (now: number) => layers(on, now, show('fireworks')).layers.map(l => l.name)
  expect(names(NOW + 900)).toEqual(names(NOW))
  expect(names(NOW + BLOW_MS) === names(NOW)).toBe(false)
})

test('without motion all stands still: no leaves, no rain, no show, and no animation in what is left', () => {
  const on = stage({ isMoving: false, foe: { key: 'a', name: 'A', done: 2, total: 5, before: 1, at: NOW }, omen: { leaves: 3, isEmber: false, stormAt: NOW, clearedAt: 0 } })
  const { layers: made, changesAt } = layers(on, NOW, show('awaken'))
  expect(made.map(l => l.slot)).toEqual(['village', 'storm', 'lights', 'dragon-0', 'foe'])
  for (const l of made.filter(m => m.slot === 'dragon-0' || m.slot === 'foe')) expect(l.make(NOW).includes('animation:')).toBe(false)
  expect(changesAt).toBe(0)
})

test('the dragon comes, breathes, is hit, and falls into embers', () => {
  const kind = (more: Partial<Champion>, now: number) => doingOf(champion(more), now, true).kind
  expect(kind({ comesAt: NOW }, NOW + 10)).toBe('comes')
  expect(kind({ comesAt: NOW }, NOW + COMES_MS)).toBe('idle')
  expect(kind({ comesAt: 1, strikeAt: NOW }, NOW + 10)).toBe('strike')
  expect(kind({ fallsAt: NOW }, NOW + 10)).toBe('strike')
  expect(kind({ fallsAt: NOW }, NOW + BLOW_MS)).toBe('falls')
  expect(kind({ fallsAt: NOW }, NOW + FALLS_MS)).toBe('gone')
  expect(slots(stage({ champions: [champion({ fallsAt: 1 })] })).some(s => s.startsWith('dragon'))).toBe(false)
})

test('the painting is drawn again when the first thing in it ends', () => {
  const foe = { key: 'a', name: 'A', done: 2, total: 5, before: 1, at: NOW }
  expect(layers(stage()).changesAt).toBe(0)
  expect(layers(stage({ foe })).changesAt).toBe(NOW + FOE_MS)
  expect(layers(stage({ foe, champions: [champion({ strikeAt: NOW })] })).changesAt).toBe(NOW + BLOW_MS)
  expect(layers(stage({ omen: { ...NO_OMEN, stormAt: NOW } })).changesAt).toBe(NOW + RAINS_MS)
})

test('new windows light when the sparks reach them', () => {
  const ray = show('ray')
  expect(litDuring(ray, 8, NOW)).toEqual({ lit: 5, changesAt: ray.at + ARRIVES_MS })
  expect(litDuring(ray, 8, ray.at + ARRIVES_MS)).toEqual({ lit: 8, changesAt: 0 })
  expect(litDuring(show('fireworks'), 8, NOW)).toEqual({ lit: 8, changesAt: 0 })
  expect(litDuring({ ...ray, from: 8 }, 6, NOW)).toEqual({ lit: 6, changesAt: 0 })
})

test('a frame of a sheet lies within the painting', () => {
  for (const kind of ['idle', 'strike'] as const) {
    for (const name of ['nameless', 'seraph-4', 'boss'] as const) {
      const { x, y, width, height } = areaOf(name, kind)
      expect(x >= 0 && y >= 0 && x + width <= SCENE_W && y + height <= SCENE_H).toBe(true)
    }
  }
})

test('the parts of a figure take turns: at every moment of a loop or a fall some part shows', () => {
  for (const more of [{}, { strikeAt: NOW }, { comesAt: NOW }, { fallsAt: NOW - BLOW_MS }]) {
    const films = layers(stage({ champions: [champion(more)] })).layers.filter(l => l.slot.startsWith('dragon')).map(l =>
      [...l.make(NOW).matchAll(/([\d.]+)%\{opacity:(\d)/g)].map(([, at, seen]) => ({ at: Number(at), isSeen: seen === '1' })))
    expect(films.length).toBe(2)
    for (let at = 0; at <= 100; at += 0.5) expect(films.some(film => film.filter(f => f.at <= at).at(-1)?.isSeen === true)).toBe(true)
  }
})
