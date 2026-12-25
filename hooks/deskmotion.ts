import type { Foe, Show } from '../types'
import { FAR, HEART, TITLE_FROM_MS, TITLE_TO_MS, WAVE_FROM_MS, WAVE_TO_MS } from './awaken'
import { BAND, TITLES } from './banner'
import type { TitleName } from './banner'
import { SCENE_H, SCENE_W, noise, smooth } from './canvas'
import type { Rgb } from './canvas'
import { BLOW_MS, BREATH_FRAME_MS, COMES_MS, FADE_FRAMES, FALLS_MS } from './champion'
import type { Champion } from './champion'
import type { Cut } from './cuts'
import { areaOf } from './deskfigures'
import type { SheetKind } from './deskfigures'
import { FOE_MS, BAR, barAt } from './foe'
import { IDLE_FRAMES, STRIKE_FRAMES } from './figures'
import type { FigureName } from './figures'
import { BURST_MS, CLIMB_MS, COLORS, FALL, REACH, showOf } from './fireworks'
import { ARRIVES_MS, FLARE_MS, FLIGHT_MS, HALL, SPARKS, SPREAD_MS, wayOf } from './ray'
import { CHANGES_MS, PILLAR, RISE_MS, strengthAt } from './rise'
import { AWAKEN_MS, FELLED_MS } from './show'
import { BOLT_EVERY_MS, BOLT_MS, CLEARS_MS, COMES_MS as STORM_COMES_MS, LANES, LEAVES, RAINS_MS, RAIN_ENDS_MS, SKIES } from './sky'
import type { Signs } from './sky'
import type { Stage } from './stage'
import { INDOORS } from './towers'
import { WINDOWS } from './world'

/**
 * What moves in the painting in the desktop app. The app repaints no picture in place as a terminal does, but plays the CSS animations of an SVG by itself:
 * each layer is one SVG over the whole painting, made once for what it shows, as another markup starts its animations anew.
 */

type Point = { x: number; y: number }
/** A small picture as base64 and where it lies in the painting. */
export type Placed = Cut & { webp: string }
/** assets/desk/pictures.json: small pictures in the order of cuts.ts, COLORS and TITLES, the middle of each window group, and in how many parts each figure's frames are kept. */
export type DeskPictures = { sheets: Record<string, number>; houses: Placed[]; fires: Placed[]; windows: Placed[]; bursts: string[]; titles: Array<{ webp: string; width: number; height: number }>; targets: Point[] }
/** A layer: `name` tells it from what stood there before, `make` its markup as of `now`. */
export type Layer = { slot: string; name: string; alt: string; make: (now: number) => string }
/** The frames of a figure, base64, in the parts that fit into an Svg each; undefined while one cannot be read. */
export type SheetOf = (name: FigureName, kind: SheetKind) => readonly string[] | undefined

const WAX: Rgb = [255, 140, 44]
const GOLD: Rgb = [255, 206, 104]
const LEAF: Rgb = [255, 220, 140]
const EMBER: Rgb = [255, 110, 48]
const RAIN: Rgb = [176, 198, 228]
const BOLT: Rgb = [214, 226, 255]
const CLOUD: Rgb = [15, 18, 30]
/** Drawn wider than any pane: the app brings it down to the width there is. */
const DRAWN = { width: 4000, height: 1600 }
const FLICKER_MS = 1200
const BREATH_MS = IDLE_FRAMES * BREATH_FRAME_MS
const PILLAR_STEPS = 16
const WAY_STEPS = 8
const DROPS = 36
const BOLTS = 3
const SHOWER = 50
/** When the wave of the awakening has passed most windows. */
const AWAKEN_LIGHTS_MS = 1500

const n1 = (v: number): string => String(Math.round(v * 10) / 10)
const n3 = (v: number): string => String(Math.round(v * 1000) / 1000)
const ms = (v: number): string => `${Math.round(v)}ms`
const rgb = (c: Rgb): string => `rgb(${c.join()})`
const range = (count: number): number[] => Array.from({ length: count }, (_, i) => i)

function svg(css: string, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${DRAWN.width}" height="${DRAWN.height}" viewBox="0 0 ${SCENE_W} ${SCENE_H}"><style>${css}</style>${body}</svg>`
}

/** A small picture where it was cut from the painting. */
const cutImage = ({ x, y, width, height, webp }: Placed): string => `<image x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="none" href="data:image/webp;base64,${webp}"/>`

/** Light that thins out from its middle, for circles filled with `url(#id)`. */
function light(id: string, color: Rgb, power = 2): string {
  const stops = [0, 0.25, 0.5, 0.75, 1].map(at => `<stop offset="${at}" stop-color="${rgb(color)}" stop-opacity="${n3((1 - at) ** power)}"/>`)

  return `<radialGradient id="${id}">${stops.join('')}</radialGradient>`
}

/** Keyframes from a value for each share of the time. */
const frames = (name: string, steps: readonly [number, string][]): string => `@keyframes ${name}{${steps.map(([at, css]) => `${n1(at * 100)}%{${css}}`).join('')}}`

const placed = (picture: Placed | undefined): string => (picture === undefined ? '' : cutImage(picture))

// ---- the painting

/** The painting itself, finer and in more colours than the one a terminal gets. */
export const castleLayer = (lit: number, avif: string): Layer => ({
  slot: 'castle',
  name: String(lit),
  alt: `Citadel, ${lit} of ${WINDOWS.length} windows lit`,
  make: () => svg('', `<image width="${SCENE_W}" height="${SCENE_H}" preserveAspectRatio="none" href="data:image/avif;base64,${avif}"/>`),
})

// ---- the village

export function villageLayer({ houses }: Stage, pictures: DeskPictures): Layer[] {
  if (houses.length === 0) return []
  const lots = houses.map(h => h.lot).sort((a, b) => a.y + a.height - b.y - b.height)

  return [{ slot: 'village', name: lots.map(l => l.index).join(), alt: 'Làng', make: () => svg('', lots.map(l => placed(pictures.houses[l.index])).join('')) }]
}

// ---- the towers' lights

function beacon(seat: number, cut: Placed): string {
  const { x, y, width, height } = cut
  const late = `animation-delay:-${ms(seat * 325)}`
  const halo = `<circle class="halo" style="${late}" cx="${x + width / 2}" cy="${y + height / 2}" r="46" fill="url(#wax)"/>`
  if (INDOORS.has(seat)) return `${halo}<g class="inside" style="${late}">${cutImage(cut)}</g>`
  // the iron basket stands still under the flame
  const basket = y + height * 0.7
  const part = (id: string, top: number, tall: number): string => `<clipPath id="${id}"><rect x="${x - 12}" y="${top}" width="${width + 24}" height="${tall}"/></clipPath>`

  return `${halo}${part(`b${seat}`, basket, height)}${part(`f${seat}`, y - 20, basket - y + 20)}<g clip-path="url(#b${seat})">${cutImage(cut)}</g>
<g clip-path="url(#f${seat})"><g class="flame" style="${late};transform-origin:${n1(x + width / 2)}px ${n1(basket)}px">${cutImage(cut)}</g></g>`
}

function candles(seat: number, cut: Placed): string {
  return `<g class="candle" style="animation-delay:-${ms(seat * 325)}"><circle cx="${cut.x + cut.width / 2}" cy="${cut.y + cut.height / 2}" r="20" fill="url(#wax)" opacity=".45"/>${cutImage(cut)}</g>`
}

export function lightsLayer({ towers, isMoving }: Stage, pictures: DeskPictures): Layer[] {
  const lit = towers.filter(t => t.light !== 'dark').sort((a, b) => a.seat - b.seat)
  if (lit.length === 0) return []
  const css = [
    '.halo{opacity:.62}.candle{opacity:.84}',
    isMoving ? `.halo{animation:halo ${FLICKER_MS}ms ease-in-out infinite}.flame{animation:flame ${FLICKER_MS}ms ease-in-out infinite}.inside{animation:inside ${FLICKER_MS / 2}ms ease-in-out infinite}.candle{animation:candle ${FLICKER_MS}ms ease-in-out infinite}` : '',
    frames('halo', [[0, 'opacity:.62'], [0.25, 'opacity:.78'], [0.75, 'opacity:.46'], [1, 'opacity:.62']]),
    frames('flame', [[0, 'transform:skewX(0) scaleY(1)'], [0.13, 'transform:skewX(-5deg) scaleY(1.08)'], [0.25, 'transform:skewX(1deg) scaleY(1.16)'], [0.38, 'transform:skewX(6deg) scaleY(1.08)'], [0.5, 'transform:skewX(0) scaleY(1)'], [0.63, 'transform:skewX(-6deg) scaleY(.93)'], [0.75, 'transform:skewX(-1deg) scaleY(.87)'], [0.88, 'transform:skewX(5deg) scaleY(.93)'], [1, 'transform:skewX(0) scaleY(1)']]),
    frames('inside', [[0, 'opacity:.86'], [0.25, 'opacity:1'], [0.75, 'opacity:.72'], [1, 'opacity:.86']]),
    frames('candle', [0, 0.1, 0.2, 0.35, 0.5, 0.6, 0.75, 0.85, 1].map((t): [number, string] => [t, `opacity:${n3(0.76 + 0.16 * Math.sin(t * 2 * Math.PI) + 0.08 * Math.sin(t * 6 * Math.PI + 1))}`])),
  ].join('')

  return [{
    slot: 'lights',
    name: `${isMoving}:${lit.map(t => `${t.seat}${t.light}`).join()}`,
    alt: 'Ánh đèn trên tháp',
    make: () => svg(css, light('wax', WAX) + lit.map(({ seat, light: kind }) => {
      const cut = (kind === 'beacon' ? pictures.fires : pictures.windows)[seat]
      if (cut === undefined) return ''

      return kind === 'beacon' ? beacon(seat, cut) : candles(seat, cut)
    }).join('')),
  }]
}

// ---- the sky

/** A leaf or an ember that falls `down` and drifts `aside`, swaying and turning; `n` picks how. */
function leaf(n: number, from: Point, by: Point, lasts: number, delay: number, isEmber: boolean, extra = ''): string {
  const size = 3.2 + 1.6 * noise(n + 0.9)
  const shape = isEmber
    ? `<circle r="8" fill="url(#ember)"/><ellipse rx="${n1(size * 0.7)}" ry="1" fill="rgb(255,196,112)"/>`
    : `<ellipse rx="${n1(size)}" ry="1.2" fill="${rgb(noise(n + 0.2) > 0.6 ? LEAF : GOLD)}"/>`

  return `<g transform="translate(${n1(from.x)} ${n1(from.y)})"><g class="fall" style="--x:${n1(by.x)}px;--y:${n1(by.y)}px;animation-duration:${ms(lasts)};animation-delay:${ms(delay)}${extra}"><g class="sway" style="animation-delay:-${ms(noise(n + 0.1) * 1800)}"><g class="turn" style="animation-delay:-${ms(noise(n + 0.6) * 2400)}">${shape}</g></g></g></g>`
}

const LEAF_CSS = [
  '.fall{opacity:0;animation:fall 6s linear infinite}.sway{animation:sway 1.8s ease-in-out infinite alternate}.turn{animation:turn 2.4s linear infinite}',
  frames('fall', [[0, 'opacity:0;transform:none'], [0.12, 'opacity:.95'], [0.8, 'opacity:.95'], [1, 'opacity:0;transform:translate(var(--x),var(--y))']]),
  frames('sway', [[0, 'transform:translateX(-8px)'], [1, 'transform:translateX(8px)']]),
  frames('turn', [[0, 'transform:rotate(0) scaleX(1)'], [0.5, 'transform:rotate(180deg) scaleX(.5)'], [1, 'transform:rotate(360deg) scaleX(1)']]),
].join('')

export function leavesLayer(omen: Signs, isMoving: boolean): Layer[] {
  const count = LEAVES[omen.leaves] ?? 0
  if (!isMoving || count === 0) return []
  // no leaves fall where the dragon stands
  const lanes = omen.hasDragon === true ? LANES.slice(0, 1) : LANES

  return [{
    slot: 'leaves',
    name: `${count}:${omen.isEmber}:${lanes.length}`,
    alt: omen.isEmber ? 'Tàn lửa rơi' : 'Lá rơi',
    make: () => svg(LEAF_CSS, light('ember', EMBER) + lanes.map((lane, side) => range(count).map(i => {
      const n = i * 7.7 + side * 101
      const lasts = 5200 + 2600 * noise(n)
      const x = lane.x0 + (lane.x1 - lane.x0) * (0.14 + 0.62 * noise(n + 3.3))

      return leaf(n, { x, y: lane.y0 }, { x: lane.open === 'left' ? -14 : 14, y: lane.y1 - lane.y0 }, lasts, -lasts * noise(n + 0.4), omen.isEmber)
    }).join('')).join('')),
  }]
}

/** The way of a bolt with one branch, as path data. */
function boltPath(seed: number, x: number, tall: number): string {
  let [px, py] = [x, 0]
  let path = `M${n1(px)} 0`
  let branch = ''
  const lean = (noise(seed + 7) - 0.5) * 0.4
  for (let i = 0; i < 9 && py < tall; i += 1) {
    px += (noise(seed * 17 + i * 1.3) - 0.5 + lean) * 34
    py += 11 + noise(seed * 17 + i * 2.1) * 10
    path += `L${n1(px)} ${n1(py)}`
    if (i !== 3) continue
    let [bx, by] = [px, py]
    branch = `M${n1(bx)} ${n1(by)}`
    for (let k = 0; k < 4; k += 1) {
      bx += (noise(seed * 23 + k * 1.7) - 0.5 + (lean > 0 ? -0.5 : 0.5)) * 34
      by += 11 + noise(seed * 23 + k) * 10
      branch += `L${n1(bx)} ${n1(by)}`
    }
  }

  return path + branch
}

function rainOn(side: number): string {
  const sky = SKIES[side]!
  const tall = sky.y1 - sky.y0 + 20
  const wide = sky.x1 - sky.x0
  const drops = range(DROPS).map(i => {
    const n = side * 97 + i
    const x = sky.x0 + noise(n * 3.1) * wide
    const inner = sky.open === 'left' ? sky.x1 - x : x - sky.x0
    const lasts = tall / (0.62 * (0.8 + 0.4 * noise(n)))

    return `<path class="drop" d="M${n1(x)} -20l-4.4 20" opacity="${n3(0.6 * smooth(0, 120, inner))}" style="animation-duration:${ms(lasts)};animation-delay:-${ms(lasts * noise(n + 0.5))}"/>`
  })
  const bolts = range(BOLTS).map(i => {
    const at = sky.x0 + wide * (sky.open === 'left' ? 0.18 : 0.42) + wide * 0.4 * noise(i * 13 + side * 5 + 3)
    const d = boltPath(i * 13 + side * 5 + 3, at, 190)

    return `<g class="bolt" style="animation-delay:${ms(900 + side * 2300 + i * BOLT_EVERY_MS)}"><ellipse cx="${n1(at)}" cy="70" rx="150" ry="90" stroke="none" fill="url(#flash)"/><path d="${d}" stroke-width="5" opacity=".2"/><path d="${d}" stroke-width="1.5"/></g>`
  })

  return drops.join('') + bolts.join('')
}

const clouds = (): string => SKIES.map((sky, side) => range(16).map(i => {
  const n = side * 41 + i
  const wide = sky.x1 - sky.x0
  // thick at the picture's edge, open towards the tree
  const out = noise(n * 1.7) ** 1.3 * 0.8
  const x = sky.open === 'left' ? sky.x0 + out * wide : sky.x1 - out * wide

  return `<ellipse cx="${n1(x)}" cy="${n1(noise(n + 0.3) * 130)}" rx="${n1(70 + 60 * noise(n + 0.6))}" ry="${n1(26 + 26 * noise(n + 0.8))}" fill="url(#cloud)"/>`
}).join('')).join('')

/** Clouds that come, and, while it is young, rain and lightning; they go when it clears. */
export function stormLayer(omen: Signs, isMoving: boolean, now: number): Layer[] {
  const { stormAt, clearedAt } = omen
  if (stormAt === 0 || (clearedAt !== 0 && (!isMoving || now - clearedAt >= CLEARS_MS))) return []
  const isWet = isMoving && now - stormAt < RAINS_MS

  return [{
    slot: 'storm',
    name: `${stormAt}:${clearedAt}:${isWet}:${isMoving}`,
    alt: 'Giông',
    make: at => {
      const css = [
        isMoving ? `.storm{animation:come ${STORM_COMES_MS}ms ease-in-out ${ms(stormAt - at)} both${clearedAt === 0 ? '' : `,go ${CLEARS_MS}ms ease-in-out ${ms(clearedAt - at)} forwards`}}` : '',
        `.rain{animation:go ${RAIN_ENDS_MS}ms linear ${ms(stormAt + RAINS_MS - RAIN_ENDS_MS - at)} forwards}`,
        `.drop{stroke:${rgb(RAIN)};stroke-width:1;fill:none;animation:drop .4s linear infinite}.bolt{opacity:0;fill:none;stroke:${rgb(BOLT)};animation:bolt ${BOLTS * BOLT_EVERY_MS}ms linear infinite}`,
        frames('come', [[0, 'opacity:0'], [1, 'opacity:1']]),
        frames('go', [[0, 'opacity:1'], [1, 'opacity:0']]),
        frames('drop', [[0, 'transform:none'], [1, 'transform:translate(-51px,234px)']]),
        frames('bolt', [[0, 'opacity:1'], [(BOLT_MS * 0.4) / (BOLTS * BOLT_EVERY_MS), 'opacity:.45'], [BOLT_MS / (BOLTS * BOLT_EVERY_MS), 'opacity:0'], [1, 'opacity:0']]),
      ].join('')
      const fade = `<linearGradient id="down" x2="0" y2="1"><stop offset=".5" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient><mask id="low" maskUnits="userSpaceOnUse" x="0" y="0" width="${SCENE_W}" height="214"><rect width="${SCENE_W}" height="214" fill="url(#down)"/></mask>`

      return svg(css, `${light('cloud', CLOUD, 1.2)}${light('flash', BOLT, 1.6).replaceAll('stop-opacity="1"', 'stop-opacity=".55"')}${fade}<g class="storm">${clouds()}${isWet ? `<g class="rain" mask="url(#low)">${rainOn(0)}${rainOn(1)}</g>` : ''}</g>`)
    },
  }]
}

// ---- the knight and the dragon

/** What a figure does now, since when, and when that ends (0 = it stays so). */
export type Doing = { kind: 'idle' | 'strike' | 'comes' | 'falls' | 'gone'; at: number; endsAt: number }

export function doingOf({ strikeAt, comesAt, fallsAt }: Champion, now: number, isMoving: boolean): Doing {
  if (!isMoving) return { kind: fallsAt === 0 ? 'idle' : 'gone', at: 0, endsAt: 0 }
  if (fallsAt !== 0 && now >= fallsAt + FALLS_MS) return { kind: 'gone', at: fallsAt, endsAt: 0 }
  if (fallsAt !== 0 && now >= fallsAt + BLOW_MS) return { kind: 'falls', at: fallsAt + BLOW_MS, endsAt: fallsAt + FALLS_MS }
  const hitAt = fallsAt === 0 ? strikeAt : fallsAt
  if (hitAt !== 0 && now - hitAt < BLOW_MS) return { kind: 'strike', at: hitAt, endsAt: hitAt + BLOW_MS }
  if (comesAt !== 0 && now - comesAt < COMES_MS) return { kind: 'comes', at: comesAt, endsAt: comesAt + COMES_MS }

  return { kind: 'idle', at: 0, endsAt: 0 }
}

export const sheetFor = (kind: Doing['kind']): SheetKind | undefined => (kind === 'gone' ? undefined : kind === 'idle' || kind === 'strike' ? kind : 'fade')

const SHEET_FRAMES: Readonly<Record<SheetKind, number>> = { idle: IDLE_FRAMES, strike: STRIKE_FRAMES, fade: FADE_FRAMES }

/** A part of a figure's frames stays this much longer than its last one: the next part is another Svg, whose clock may be a little behind. */
const OVERLAP_MS = 40

/** When each frame of a part shows, as keyframes over all `count` frames: `first` is the part's first one, `own` how many it has. Outside its time a part is clear. */
function filmOf(first: number, own: number, count: number, tall: number, lasts: number): string {
  const steps = range(own).map((i): [number, string] => [(first + i) / count, `opacity:1;transform:translateY(-${tall * i}px)`])
  const last = first + own
  const hidden = `opacity:0;transform:translateY(-${tall * (own - 1)}px)`
  const before: [number, string][] = first === 0 ? [] : [[0, 'opacity:0']]
  // the last frame holds to the end
  const after: [number, string][] = last === count ? [[1, steps.at(-1)?.[1] ?? '']] : [[last / count + OVERLAP_MS / lasts, hidden], [1, hidden]]

  return `@keyframes play{${[...before, ...steps, ...after].map(([at, css]) => `${n3(at * 100)}%{${css}}`).join('')}}`
}

/** A figure: its frames drawn past a window one frame large, each part of them in an Svg of its own. None when they are not there. */
export function championLayers(champion: Champion, isMoving: boolean, now: number, sheetOf: SheetOf): Layer[] {
  const { kind, at } = doingOf(champion, now, isMoving)
  const { name } = champion.figure
  const sheet = sheetFor(kind)
  const parts = sheet === undefined ? undefined : sheetOf(name, sheet)
  if (sheet === undefined || parts === undefined) return []
  const { x, y, width, height } = areaOf(name, sheet)
  const count = SHEET_FRAMES[sheet]
  const lasts = { idle: BREATH_MS, strike: BLOW_MS, comes: COMES_MS, falls: FALLS_MS - BLOW_MS, gone: 0 }[kind]
  const ends = range(parts.length + 1).map(i => Math.round((count * i) / parts.length))

  return parts.flatMap((avif, i): Layer[] => {
    const [first, own] = [ends[i]!, ends[i + 1]! - ends[i]!]
    // at rest only the first frame is seen
    if (!isMoving && i > 0) return []

    return [{
      slot: `${champion.seat === 'left' ? 'knight' : 'dragon'}-${i}`,
      name: `${name}:${kind}:${at}:${isMoving}`,
      alt: champion.seat === 'left' ? 'Hiệp sĩ' : 'Rồng',
      make: made => {
        const play = kind === 'idle' ? `${lasts}ms step-end -${ms(made % lasts)} infinite` : `${lasts}ms step-end ${ms(at - made)} both`
        // out of the embers it comes the other way round
        const film = kind === 'comes' ? backwards(first, own, count, height, lasts) : filmOf(first, own, count, height, lasts)
        const css = isMoving ? `.sheet{animation:play ${play}}${film}` : ''

        return svg(css, `<svg x="${x}" y="${y}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><image class="sheet" width="${width}" height="${height * own}" preserveAspectRatio="none" href="data:image/avif;base64,${avif}"/></svg>`)
      },
    }]
  })
}

/** The same with the frames from the last to the first. */
function backwards(first: number, own: number, count: number, tall: number, lasts: number): string {
  const begins = count - first - own
  const steps = range(own).map((i): [number, string] => [(begins + i) / count, `opacity:1;transform:translateY(-${tall * (own - 1 - i)}px)`])
  const before: [number, string][] = begins === 0 ? [] : [[0, 'opacity:0']]
  const after: [number, string][] = first === 0 ? [[1, 'opacity:1;transform:none']] : [[(begins + own) / count + OVERLAP_MS / lasts, 'opacity:0'], [1, 'opacity:0']]

  return `@keyframes play{${[...before, ...steps, ...after].map(([at, css]) => `${n3(at * 100)}%{${css}}`).join('')}}`
}

// ---- the foe's bar

export function foeLayer(foe: Foe | null, isMoving: boolean, now: number): Layer[] {
  if (foe === null) return []
  const isHit = isMoving && foe.at !== 0 && now - foe.at < FOE_MS

  return [{
    slot: 'foe',
    name: `${foe.key}:${foe.done}/${foe.total}:${isHit ? foe.at : 0}`,
    alt: `Còn ${foe.total - foe.done} trên ${foe.total} việc`,
    make: made => {
      const long = BAR.x1 - BAR.x0
      const tall = BAR.y1 - BAR.y0
      const { health } = barAt(foe, now, false)
      const before = Math.min(1, Math.max(0, (foe.total - foe.before) / Math.max(1, foe.total)))
      const [middle, e] = [(BAR.y0 + BAR.y1) / 2, 2.4]
      const bar = (part: string, share: number, fill: string): string => `<rect class="${part}" x="${BAR.x0}" y="${BAR.y0}" width="${n1(long * share)}" height="${tall}" fill="${fill}"/>`
      const delay = ms(foe.at - made)
      const from = (share: number): string => `transform:scaleX(${n3(share / Math.max(0.001, health))})`
      const css = !isHit ? '' : [
        `.blood,.trail{transform-origin:${BAR.x0}px 0}`,
        health > before ? `.blood{animation:grow 900ms ease-out ${delay} both}` : `.trail{animation:drain 700ms ease-in-out ${ms(foe.at + 600 - made)} both}.white{animation:out 220ms linear ${delay} both}`,
        frames('grow', [[0, from(before)], [1, 'transform:none']]),
        frames('drain', [[0, 'transform:none'], [1, `transform:scaleX(${n3(health / Math.max(0.001, before))})`]]),
        frames('out', [[0, 'opacity:1'], [0.5, 'opacity:1'], [1, 'opacity:0']]),
      ].join('')
      const frame = `<path d="M${BAR.x0 - 7} ${middle}L${BAR.x0} ${BAR.y0 - e}H${BAR.x1}L${BAR.x1 + 7} ${middle}L${BAR.x1} ${BAR.y1 + e}H${BAR.x0}Z" fill="rgb(150,122,70)" opacity=".85"/>`
      const trail = isHit && before > health ? `${bar('trail', before, 'rgb(226,184,96)')}${bar('white', before, 'rgb(255,246,226)')}` : ''

      return svg(css, `<linearGradient id="blood" x2="0" y2="1"><stop stop-color="rgb(196,66,52)"/><stop offset="1" stop-color="rgb(146,38,34)"/></linearGradient>${frame}${bar('empty', 1, 'rgb(16,14,20)')}${trail}${bar('blood', health, 'url(#blood)')}`)
    },
  }]
}

// ---- the shows

/** A title on its dark band: `delay` until it begins, `lasts` until it is gone. */
function banner(pictures: DeskPictures, title: TitleName, delay: number, lasts: number): { css: string; body: string } {
  const letters = pictures.titles[TITLES.indexOf(title)]
  const [top, tall] = [BAND.y - BAND.reach, BAND.reach * 2]

  return {
    css: `.band,.title{opacity:0;animation:band ${lasts}ms ease-in-out ${ms(delay)} both}.title{animation-name:title}${frames('band', [[0, 'opacity:0'], [0.16, 'opacity:1'], [0.8, 'opacity:1'], [1, 'opacity:0']])}${frames('title', [[0, 'opacity:0'], [0.06, 'opacity:0'], [0.26, 'opacity:1'], [0.78, 'opacity:1'], [0.96, 'opacity:0'], [1, 'opacity:0']])}`,
    body: `<linearGradient id="dark" x2="0" y2="1"><stop stop-opacity="0"/><stop offset=".28" stop-opacity=".74"/><stop offset=".72" stop-opacity=".74"/><stop offset="1" stop-opacity="0"/></linearGradient><rect class="band" y="${top}" width="${SCENE_W}" height="${tall}" fill="url(#dark)"/>${letters === undefined ? '' : `<image class="title" x="${(SCENE_W - letters.width) / 2}" y="${BAND.y - letters.height / 2}" width="${letters.width}" height="${letters.height}" href="data:image/webp;base64,${letters.webp}"/>`}`,
  }
}

const aimsNow = ({ targets }: DeskPictures, from: number, to: number): Point[] => {
  const lit = targets.slice(from, to)

  return lit.length > 0 ? lit : [targets[Math.min(to, targets.length - 1)] ?? HALL]
}

function rayShow(show: Show, pictures: DeskPictures, start: number): string {
  const aims = aimsNow(pictures, show.from, show.to)
  const css: string[] = [`.spark{opacity:0;animation:${FLIGHT_MS}ms linear both}.flare{opacity:0;animation:flare ${FLARE_MS}ms ease-out ${ms(start + ARRIVES_MS)}}`]
  css.push(frames('flare', [[0, `opacity:${show.to > show.from ? 1 : 0.55};transform:scale(1)`], [1, 'opacity:0;transform:scale(.4)']]))
  const sparks = range(SPARKS).map(i => {
    const n = show.seed * 31 + i
    const at = wayOf(n, aims[i % aims.length]!)
    css.push(frames(`s${i}`, range(WAY_STEPS + 1).map((k): [number, string] => {
      const { x, y } = at(k / WAY_STEPS)

      return [k / WAY_STEPS, `opacity:${k === 0 ? 0 : 1};transform:translate(${n1(x)}px,${n1(y)}px)`]
    })))
    const leaves = start + noise(n + 0.53) * SPREAD_MS
    const tail = range(4).map(k => `<circle class="spark" r="${n1(2.2 - k * 0.45)}" fill="${k === 0 ? 'rgb(255,244,214)' : 'rgb(255,214,120)'}" style="animation-name:s${i};animation-delay:${ms(leaves + k * 26)};animation-fill-mode:none"/>`)

    return `<circle class="spark" r="11" fill="url(#gold)" style="animation-name:s${i};animation-delay:${ms(leaves)};animation-fill-mode:none"/>${tail.join('')}`
  })
  const flares = aims.map(({ x, y }) => `<g transform="translate(${n1(x)} ${n1(y)})"><g class="flare"><circle r="58" fill="url(#gold)"/><circle r="16" fill="url(#white)"/><ellipse rx="46" ry="1.4" fill="url(#white)"/><ellipse rx="1.4" ry="46" fill="url(#white)"/></g></g>`)

  return svg(css.join(''), light('gold', [255, 214, 120], 2.4) + light('white', [255, 244, 214], 1.2) + sparks.join('') + flares.join(''))
}

function fireworksShow(show: Show, pictures: DeskPictures, start: number): string {
  const opens = BURST_MS - CLIMB_MS
  const css = [
    `.rocket{opacity:0;animation:climb ${CLIMB_MS}ms ease-out}.open{opacity:0;animation:open ${opens}ms cubic-bezier(.215,.61,.355,1)}.sink{animation:sink ${opens}ms ease-in both}.dim{animation:dim ${opens}ms linear both}.core{opacity:0;animation:core ${Math.round(opens / 6)}ms linear}`,
    frames('climb', [[0, `opacity:1;transform:translateY(${n1(REACH * 0.9)}px)`], [1, 'opacity:1;transform:none']]),
    frames('open', [[0, 'opacity:1;transform:scale(.12)'], [1, 'opacity:1;transform:scale(1)']]),
    frames('sink', [[0, 'transform:none'], [1, `transform:translateY(${FALL}px)`]]),
    // from the middle on the rays go out, not evenly
    frames('dim', [[0, 'opacity:1'], [0.4, 'opacity:1'], [0.55, 'opacity:.8'], [0.6, 'opacity:.62'], [0.65, 'opacity:.7'], [0.7, 'opacity:.42'], [0.75, 'opacity:.5'], [0.82, 'opacity:.24'], [0.88, 'opacity:.26'], [1, 'opacity:0']]),
    frames('core', [[0, 'opacity:1'], [1, 'opacity:0']]),
  ].join('')

  return svg(css, showOf(show.seed).map(({ x, y, delay, seed }) => {
    const at = start + delay
    const own = seed % COLORS.length
    const trail = range(3).map(k => `<circle class="rocket" r="${n1(3 - k * 0.7)}" fill="${rgb(COLORS[own]!)}" style="animation-delay:${ms(at + k * 28)}"/>`).join('')
    const late = `style="animation-delay:${ms(at + CLIMB_MS)}"`
    const picture = `<image x="-${REACH}" y="-${REACH}" width="${REACH * 2}" height="${REACH * 2}" href="data:image/webp;base64,${pictures.bursts[own] ?? ''}"/>`

    return `<g transform="translate(${x} ${y})">${trail}<circle class="core" r="26" fill="url(#white)" ${late}/><g class="sink" ${late}><g class="dim" ${late}><g class="open" ${late}>${picture}</g></g></g></g>`
  }).join('') + light('white', [255, 244, 214], 1.2))
}

function riseShow(show: Show, pictures: DeskPictures, start: number, glow: Rgb): string {
  const title = banner(pictures, show.kind === 'pact' ? 'pact' : 'rise', start, RISE_MS)
  const [left, wide] = [PILLAR.x - PILLAR.reach, PILLAR.reach * 2]
  const white: Rgb = [255, 250, 232]
  const css = [
    `.pillar{opacity:0;animation:pillar ${RISE_MS}ms linear ${ms(start)} both}.narrow{transform-origin:${PILLAR.x}px 0;animation:narrow ${CHANGES_MS}ms ease-in-out ${ms(start)} both}`,
    `.sparks{opacity:0;animation:sparks ${RISE_MS}ms linear ${ms(start)} both}.up{animation:up 2s linear infinite}`,
    frames('pillar', range(PILLAR_STEPS + 1).map((k): [number, string] => [k / PILLAR_STEPS, `opacity:${n3(strengthAt((k / PILLAR_STEPS) * RISE_MS))}`])),
    frames('narrow', [[0, 'transform:scaleX(.3)'], [1, 'transform:none']]),
    frames('sparks', [[0, 'opacity:0'], [0.12, 'opacity:0'], [0.2, 'opacity:1'], [0.85, 'opacity:1'], [1, 'opacity:0']]),
    frames('up', [[0, 'opacity:0;transform:none'], [0.5, 'opacity:1'], [1, `opacity:0;transform:translateY(-${SCENE_H - 60}px)`]]),
    title.css,
  ].join('')
  const stops = [[0, glow, 0], [0.18, glow, 0.35], [0.36, glow, 0.95], [0.5, white, 0.97], [0.64, glow, 0.95], [0.82, glow, 0.35], [1, glow, 0]] as const
  const sparks = range(40).map(i => {
    const n = show.seed * 5 + i * 3.7
    const lasts = 1500 + 900 * noise(n)

    return `<path class="up" d="M${n1(PILLAR.x + (noise(n + 0.7) - 0.5) * PILLAR.reach * 1.5)} ${SCENE_H - 14}v4" style="animation-duration:${ms(lasts)};animation-delay:-${ms(lasts * noise(n + 0.3))}"/>`
  })

  return svg(css, `<linearGradient id="pillar">${stops.map(([at, c, o]) => `<stop offset="${at}" stop-color="${rgb(c)}" stop-opacity="${o}"/>`).join('')}</linearGradient><g class="narrow"><rect class="pillar" x="${left}" width="${wide}" height="${SCENE_H}" fill="url(#pillar)"/></g><g class="sparks" stroke="${rgb(glow)}" stroke-width="2">${sparks.join('')}</g>${title.body}`)
}

/** `count` rays from the tree's heart, as wide as the gaps between them. */
const wedges = (count: number): string => range(count).map(i => {
  const [a, b] = [i, i + 0.5].map(k => (k / count) * 2 * Math.PI) as [number, number]

  return `M0 0L${n1(700 * Math.cos(a))} ${n1(700 * Math.sin(a))}L${n1(700 * Math.cos(b))} ${n1(700 * Math.sin(b))}Z`
}).join('')

function awakenShow(show: Show, pictures: DeskPictures, start: number): string {
  const title = banner(pictures, 'awaken', start + TITLE_FROM_MS, TITLE_TO_MS - TITLE_FROM_MS)
  const css = [
    `.life{opacity:0;animation:life ${AWAKEN_MS}ms linear ${ms(start)} both}.pulse{animation:pulse 1.3s ease-in-out infinite alternate}.one,.two{animation:spin ${AWAKEN_MS}ms linear ${ms(start)} both}.two{animation-name:back}`,
    `.wave{opacity:0;animation:wave ${WAVE_TO_MS - WAVE_FROM_MS}ms cubic-bezier(.3,.1,.8,.8) ${ms(start + WAVE_FROM_MS)}}`,
    frames('life', [[0, 'opacity:0'], [0.13, 'opacity:1'], [0.7, 'opacity:1'], [0.96, 'opacity:0'], [1, 'opacity:0']]),
    frames('pulse', [[0, 'opacity:.76'], [1, 'opacity:1']]),
    frames('spin', [[0, 'transform:none'], [1, 'transform:rotate(-25deg)']]),
    frames('back', [[0, 'transform:none'], [1, 'transform:rotate(33deg)']]),
    frames('wave', [[0, 'opacity:.8;transform:scale(.05)'], [1, `opacity:.4;transform:scale(${n3(FAR / 100)})`]]),
    LEAF_CSS.replace(' infinite}.sway', ' 1}.sway'),
    title.css,
  ].join('')
  const defs = [
    light('heart', [255, 214, 120], 1.8),
    '<radialGradient id="ray" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="640"><stop offset=".03" stop-color="rgb(255,214,120)" stop-opacity="0"/><stop offset=".2" stop-color="rgb(255,214,120)" stop-opacity=".3"/><stop offset=".4" stop-color="rgb(255,214,120)" stop-opacity=".22"/><stop offset="1" stop-color="rgb(255,214,120)" stop-opacity="0"/></radialGradient>',
    '<radialGradient id="ring"><stop offset=".72" stop-color="rgb(255,214,120)" stop-opacity="0"/><stop offset=".92" stop-color="rgb(255,226,150)" stop-opacity=".75"/><stop offset="1" stop-color="rgb(255,214,120)" stop-opacity="0"/></radialGradient>',
    // the painting fades into the pane at its foot, and the light with it
    `<linearGradient id="down" x2="0" y2="1"><stop offset=".8" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient><mask id="foot" maskUnits="userSpaceOnUse" x="0" y="0" width="${SCENE_W}" height="${SCENE_H}"><rect width="${SCENE_W}" height="${SCENE_H}" fill="url(#down)"/></mask>`,
  ].join('')
  const shower = range(SHOWER).map(i => {
    const n = show.seed * 3 + i * 5.3
    const x = 250 + noise(n + 0.2) * 620

    return leaf(n, { x, y: 40 + noise(n + 0.8) * 90 }, { x: (x - HEART.x) * 0.75, y: 230 + 110 * noise(n + 0.3) }, 2300 + 900 * noise(n + 0.6), start + 700 + noise(n) * 1900, false)
  })

  return svg(css, `${defs}<g mask="url(#foot)"><g transform="translate(${HEART.x} ${HEART.y})"><g class="life"><g class="pulse"><circle r="300" fill="url(#heart)"/></g><path class="one" d="${wedges(13)}" fill="url(#ray)"/><path class="two" d="${wedges(7)}" fill="url(#ray)"/></g><circle class="wave" r="100" fill="url(#ring)"/></g></g>${shower.join('')}${title.body}`)
}

export function showLayer(show: Show | null, pictures: DeskPictures, glow: Rgb): Layer[] {
  if (show === null) return []
  const make = (now: number): string => {
    const start = show.at - now
    if (show.kind === 'ray') return rayShow(show, pictures, start)
    if (show.kind === 'pact' || show.kind === 'rise') return riseShow(show, pictures, start, glow)
    if (show.kind === 'awaken') return awakenShow(show, pictures, start)
    if (show.kind === 'fireworks') return fireworksShow(show, pictures, start)
    const { css, body } = banner(pictures, 'felled', start, FELLED_MS)

    return svg(css, body)
  }

  return [{ slot: 'show', name: `${show.kind}:${show.at}`, alt: 'Màn diễn', make }]
}

/** The window groups to show lit during a show: the new ones light when its sparks or its wave reach them. `changesAt` is when that is, 0 when it is not to come. */
export function litDuring(show: Show | null, lit: number, now: number): { lit: number; changesAt: number } {
  const after = show?.kind === 'ray' ? ARRIVES_MS : show?.kind === 'awaken' ? AWAKEN_LIGHTS_MS : undefined
  if (show === null || after === undefined || show.from >= lit || now >= show.at + after) return { lit, changesAt: 0 }

  return { lit: show.from, changesAt: show.at + after }
}

/** The layers of a stage from the back to the front, and when they next change by themselves; 0 when they do not. */
export function layersOf(stage: Stage, show: Show | null, pictures: DeskPictures, now: number, sheetOf: SheetOf): { layers: Layer[]; changesAt: number } {
  const { omen, champions, foe, isMoving } = stage
  const ends = [
    ...champions.map(c => doingOf(c, now, isMoving).endsAt),
    ...(isMoving && omen.stormAt !== 0 ? [omen.stormAt + RAINS_MS] : []),
    ...(isMoving && omen.clearedAt !== 0 ? [omen.clearedAt + CLEARS_MS] : []),
    ...(isMoving && foe !== null && foe.at !== 0 ? [foe.at + FOE_MS] : []),
  ].filter(at => at > now)
  const layers = [
    ...villageLayer(stage, pictures),
    ...stormLayer(omen, isMoving, now),
    ...leavesLayer(omen, isMoving),
    ...lightsLayer(stage, pictures),
    ...champions.flatMap(c => championLayers(c, isMoving, now, sheetOf)),
    ...foeLayer(foe, isMoving, now),
    ...(isMoving ? showLayer(show, pictures, champions.find(c => c.seat === 'left')?.glow ?? GOLD) : []),
  ]

  return { layers, changesAt: ends.length === 0 ? 0 : Math.min(...ends) }
}
