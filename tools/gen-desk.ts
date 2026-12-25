/**
 * Paints the pictures the desktop app animates, with the same code that paints them in a terminal, and writes them raw for gen-desk.py.
 *
 *     bun tools/gen-desk.ts <folder>
 *
 * The folder holds the figures as gen-desk.py cut them, ZOOM times as fine as the scene.
 * A picture with alpha is made from what the painter leaves on black and on white.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { parseTitles } from '../hooks/banner'
import { SCENE_H, SCENE_W, parseScene, patchSize, viewOf } from '../hooks/canvas'
import type { Patch } from '../hooks/canvas'
import { BLOW_MS, BREATH_FRAME_MS, FADE_FRAMES, STRIKE_FRAME_MS, paintChampion, parseFigure } from '../hooks/champion'
import type { Champion } from '../hooks/champion'
import { FIREWORK_SIZE } from '../hooks/cuts'
import { areaOf } from '../hooks/deskfigures'
import type { SheetKind } from '../hooks/deskfigures'
import { FIGURES, IDLE_FRAMES, STRIKE_FRAMES } from '../hooks/figures'
import type { FigureName } from '../hooks/figures'
import { lineOf } from '../hooks/knight'
import { targetsOf } from '../hooks/ray'
import { SCHOOL_GLOW } from '../hooks/schools'
import { parseSprites } from '../hooks/sprites'
import type { LineId } from '../types'

const ASSETS = join(import.meta.dir, '..', 'assets')
const FALLS_FRAME_MS = 250
const SOLID = 255
const ZOOM = 1.5
/** The four colours of hooks/fireworks.ts. */
const BURSTS = [[255, 214, 120], [255, 150, 62], [112, 235, 206], [255, 172, 188]] as const
const TITLE_GOLD = [255, 214, 128] as const

const out = process.argv[2]
if (out === undefined) throw new Error('usage: bun tools/gen-desk.ts <folder>')
mkdirSync(out, { recursive: true })

type Raw = { name: string; width: number; height: number; frames: number; group: string }
const list: Raw[] = []
const bytesOf = (...path: string[]): Uint8Array => new Uint8Array(readFileSync(join(ASSETS, ...path)))

function save(raw: Raw, rgba: Uint8Array): void {
  if (rgba.length !== raw.width * raw.height * raw.frames * 4) throw new Error(`${raw.name}: ${rgba.length} bytes`)
  writeFileSync(join(out!, `${raw.name}.rgba`), rgba)
  list.push(raw)
}

/** What `paint` leaves, with its alpha. */
function lifted(patch: Patch, paint: (on: Uint8Array) => void): Uint8Array {
  const { width, height } = patchSize(view, patch)
  const size = width * height * 4
  const black = new Uint8Array(size).map((_, i) => (i % 4 === 3 ? SOLID : 0))
  const white = new Uint8Array(size).fill(SOLID)
  paint(black)
  paint(white)
  const made = new Uint8Array(size)
  for (let at = 0; at < size; at += 4) {
    const alpha = SOLID - Math.min(...[0, 1, 2].map(c => white[at + c]! - black[at + c]!))
    if (alpha <= 0) continue
    for (let c = 0; c < 3; c += 1) made[at + c] = Math.min(SOLID, Math.round((black[at + c]! * SOLID) / alpha))
    made[at + 3] = alpha
  }

  return made
}

const joined = (parts: readonly Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(parts))

// one cell is one pixel of the scene
const view = viewOf(SCENE_W, SCENE_H, { width: ZOOM, height: ZOOM })

function sheet(name: FigureName, kind: SheetKind): void {
  const kept = parseFigure(name, bytesOf('knights', `${name}.bin`))
  if (kept === undefined) throw new Error(name)
  const figure = { ...kept, size: { width: Math.round(FIGURES[name].width * ZOOM), height: Math.round(FIGURES[name].height * ZOOM) }, rgba: new Uint8Array(readFileSync(join(out!, `${name}.figure`))) }
  const line = /^(.+)-\d$/.exec(name)?.[1] as LineId | undefined
  const base: Champion = { figure, seat: name === 'boss' ? 'right' : 'left', strikeAt: 0, comesAt: 0, fallsAt: 0, glow: name === 'boss' ? null : SCHOOL_GLOW[line === undefined ? 'none' : lineOf(line).school] }
  const { x, y, width, height } = areaOf(name, kind)
  const patch = { column: x, row: y, columns: width, rows: height }
  const poses = {
    idle: Array.from({ length: IDLE_FRAMES }, (_, i) => ({ on: base, now: i * BREATH_FRAME_MS })),
    strike: Array.from({ length: STRIKE_FRAMES }, (_, i) => ({ on: { ...base, strikeAt: 1 }, now: 1 + i * STRIKE_FRAME_MS })),
    fade: Array.from({ length: FADE_FRAMES }, (_, i) => ({ on: { ...base, fallsAt: 1 }, now: 1 + BLOW_MS + i * FALLS_FRAME_MS })),
  }[kind]
  save({ name: `${name}-${kind}`, ...patchSize(view, patch), frames: poses.length, group: 'sheet' }, joined(poses.map(({ on, now }) => lifted(patch, to => paintChampion(view, patch, on, now, true, to)))))
}

if (!process.argv.includes('--small')) {
  for (const name of Object.keys(FIGURES) as FigureName[]) {
    sheet(name, 'idle')
    sheet(name, 'strike')
  }
  sheet('boss', 'fade')
}

const sprites = parseSprites(bytesOf('citadel', 'sprites.bin'))
const titles = parseTitles(bytesOf('citadel', 'titles.bin'))
if (sprites === undefined || titles === undefined) throw new Error('the pictures cannot be read')
/** A mask of light in one colour; the brightest points burn white. */
const tinted = (light: Uint8Array, color: readonly number[], white: number): Uint8Array =>
  new Uint8Array([...light].flatMap(v => [...color.map(c => Math.round(c + (SOLID - c) * white * (v / SOLID) ** 4)), v]))
BURSTS.forEach((color, i) => save({ name: `bursts-${i}`, width: FIREWORK_SIZE, height: FIREWORK_SIZE, frames: 1, group: 'bursts' }, tinted(sprites.firework, color, 0.6)))
titles.forEach(({ width, height, light }, i) => save({ name: `titles-${i}`, width, height, frames: 1, group: 'titles' }, tinted(light, TITLE_GOLD, 0)))

writeFileSync(join(out, 'list.json'), JSON.stringify(list))

const scene = parseScene(bytesOf('citadel', 'scene.bin'))
if (scene === undefined) throw new Error('the painting cannot be read')
writeFileSync(join(out, 'targets.json'), JSON.stringify(targetsOf(scene).map(({ x, y }) => ({ x: Math.round(x), y: Math.round(y) }))))
