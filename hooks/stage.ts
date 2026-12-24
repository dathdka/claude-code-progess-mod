import type { Foe, Omen, Show } from '../types'
import { addRow, addTitle, beginReady, isReady, nextRow, paintAwaken, readyFor, resetAwaken } from './awaken'
import { TITLES, bandPatch, bannerOf, paintBanner } from './banner'
import type { Banner, Title } from './banner'
import { FULL, blend, encode, halved, isOverlapping, litPixels, paintPatch, patchSize, wholePatch } from './canvas'
import type { Patch, Scene, View } from './canvas'
import { burstPatch, paintBurst, showOf } from './fireworks'
import { FOE_MS, foePatch, paintFoe } from './foe'
import { aimsOf, litShare, paintRay, rayPatch } from './ray'
import { FELLED_MS } from './show'
import { NO_OMEN, isSkyMoving, resetSky, skyOver, skyPatches } from './sky'
import type { Sprites } from './sprites'
import { FLICKER_FRAMES, lightPatch, paintLight, towerZones } from './towers'
import type { Tower, Zone } from './towers'
import { houseZones, paintHouses, villagePatch } from './village'
import type { House } from './village'

/** The painting's pixels and the pictures laid over them; without titles the shows that have one play without it. */
export type Art = { scene: Scene; sprites: Sprites; titles?: readonly Title[] }
/** All that stands in the painting at one time. `isMoving` is false where nothing may move. */
export type Stage = { view: View; lit: number; towers: readonly Tower[]; houses: readonly House[]; omen: Omen; foe: Foe | null; isMoving: boolean }
/** A part of the painting that is drawn over it as a picture of its own, and what makes it another picture. A coarse one has half the pixels each way. */
export type Tile = { key: string; patch: Patch; kind: 'village' | 'sky' | 'light' | 'foe' | 'show'; isCoarse?: boolean }
export type Rgba = { rgba: string; width: number; height: number }

/** The lights and the sky repaint no more often than this many milliseconds. */
export const FRAME_MS = 100
/** All pictures of one drawing together hold 2 MiB at most; a little is left for safety. */
export const MAX_TREE_BYTES = 2 * 1024 * 1024 - 65_536
/** A house is small: the pointer finds the nearest one this many cells around it. */
const NEAR_CELLS = 0.6

/** What the kept drawings were made for; another stage starts them anew. */
let madeFor = ''
let pixels = new Map<number, Uint8Array>()
let grounds = new Map<string, Uint8Array>()
let frames = new Map<string, string>()
/** The title of a beaten phase as it lies in the band, and for which size. */
let felled: { name: string; banner: Banner } | undefined
/** What stands in the awakening's picture, from its first row to its last, and how many window groups were lit before. */
let posed: { stage: Stage; from: number } | undefined

export function resetStage(): void {
  madeFor = ''
  pixels = new Map()
  grounds = new Map()
  frames = new Map()
  felled = undefined
  posed = undefined
  resetSky()
  resetAwaken()
}

const patchName = ({ column, row, columns, rows }: Patch): string => `${column},${row},${columns},${rows}`

/** The bytes of a tile's picture. */
export function weightOf(view: View, patch: Patch): number {
  const { width, height } = patchSize(view, patch)

  return width * height * 4
}

const viewFor = (view: View, { isCoarse }: Tile): View => (isCoarse === true ? halved(view) : view)
export const totalOf = (view: View, tiles: readonly Tile[]): number => tiles.reduce((sum, t) => sum + weightOf(viewFor(view, t), t.patch), 0)

/** The tiles light enough for one drawing: on a large pane the sky gives up its fine pixels first, then all do. */
function fitting(view: View, tiles: readonly Tile[]): Tile[] {
  const tries = [tiles, tiles.map(t => (t.kind === 'sky' ? { ...t, isCoarse: true } : t))]

  return [...(tries.find(t => totalOf(view, t) <= MAX_TREE_BYTES) ?? tiles.map(t => ({ ...t, isCoarse: true })))]
}

/** The tiles a show paints in; the awakening has the whole picture. */
function showTiles({ scene }: Art, view: View, show: Show | null): Tile[] {
  if (show === null) return []
  const tile = (key: string, patch: Patch | undefined): Tile[] => (patch === undefined ? [] : [{ key, patch, kind: 'show' }])
  if (show.kind === 'ray') return tile('ray', rayPatch(view, aimsOf(scene, show.from, show.to)))
  if (show.kind === 'felled') return tile('felled', bandPatch(view))
  if (show.kind === 'awaken') return tile('awaken', wholePatch(view))

  return showOf(show.seed).flatMap((b, i) => tile(`burst-${i}`, burstPatch(view, b)))
}

/** The tiles of a stage, those drawn over others last: the village, the sky, the lights, the foe, the show. The awakening stands alone. */
export function tilesOf(art: Art, stage: Stage, show: Show | null): Tile[] {
  const { view, towers, houses, omen, foe } = stage
  const shown = showTiles(art, view, show)
  if (show?.kind === 'awaken') return fitting(view, shown)
  const village = houses.length === 0 ? undefined : villagePatch(view)
  const bar = foe === null ? undefined : foePatch(view)
  const sky = (stage.isMoving || omen.stormAt !== 0 ? skyPatches(view, omen) : []).map((patch, i): Tile => ({ key: `sky-${i}`, patch, kind: 'sky' }))
  const lights = towers.flatMap((t): Tile[] => {
    const patch = lightPatch(view, t)

    return patch === undefined ? [] : [{ key: `light-${t.seat}`, patch, kind: 'light' }]
  })
  const ground: Tile[] = village === undefined ? [] : [{ key: 'village', patch: village, kind: 'village' }]
  const rest: Tile[] = [...lights, ...(bar === undefined ? [] : [{ key: 'foe', patch: bar, kind: 'foe' as const }]), ...shown]

  return fitting(view, [...ground, ...sky, ...rest])
}

/** Whether a tile's picture is another one a frame later. */
export function isTileMoving(stage: Stage, tile: Tile, now: number): boolean {
  if (!stage.isMoving || tile.kind === 'village') return false
  if (tile.kind === 'sky') return isSkyMoving(stage.omen, now)

  return tile.kind === 'foe' ? stage.foe !== null && now - stage.foe.at < FOE_MS : true
}

export const frameAt = (now: number): number => Math.floor(now / FRAME_MS) % FLICKER_FRAMES

function keepFor(stage: Stage): void {
  const { view, lit, towers, houses } = stage
  const name = JSON.stringify([view, lit, towers, houses.map(h => h.built.key)])
  if (name === madeFor) return
  madeFor = name
  pixels = new Map()
  grounds = new Map()
  frames = new Map()
  resetSky()
}

/** The same, kept while the stage stays: what everything else is painted over. */
function groundOf(art: Art, stage: Stage, view: View, patch: Patch, lit: number): Uint8Array {
  const name = `${patchName(patch)}@${lit}/${view.cellW}`
  const kept = grounds.get(name)
  if (kept !== undefined) return kept
  const ground = freshGround(art, stage, view, patch, lit)
  grounds.set(name, ground)

  return ground
}

/** The ground a tile starts from: while a ray flies its windows are still dark. A picture that is kept, not to be painted on. */
function startOf(art: Art, stage: Stage, view: View, tile: Tile, show: Show | null, ms: number): Uint8Array {
  const lit = groundOf(art, stage, view, tile.patch, stage.lit)
  const share = tile.kind === 'show' && show?.kind === 'ray' && show.from < stage.lit ? litShare(ms) : 1
  if (share === 1) return lit
  const dark = groundOf(art, stage, view, tile.patch, show?.from ?? stage.lit)

  return share === 0 ? dark : blend(dark, lit, Math.round(share * FULL))
}

/** What a show adds to one of its tiles. */
function paintShow(art: Art, view: View, patch: Patch, show: Show, ms: number, out: Uint8Array): void {
  if (show.kind === 'ray') return paintRay(view, patch, aimsOf(art.scene, show.from, show.to), show.to > show.from, show.seed, ms, out)
  if (show.kind === 'fireworks') for (const burst of showOf(show.seed)) paintBurst(view, patch, burst, ms - burst.delay, art.sprites.firework, out)
  const title = show.kind === 'felled' ? art.titles?.[TITLES.indexOf('felled')] : undefined
  if (title === undefined) return
  const name = `${patchName(patch)}/${view.scale}`
  if (felled?.name !== name) felled = { name, banner: bannerOf(view, patch, title) }
  paintBanner(felled.banner, ms / FELLED_MS, out)
}

/** A patch as it stands without a show: a new picture of the ground with the sky's signs, the towers' lights and the foe on it. */
function standing(art: Art, stage: Stage, view: View, patch: Patch, ground: Uint8Array, now: number): Uint8Array {
  const { towers, omen, foe, isMoving } = stage
  const isSky = skyPatches(view, omen).some(p => isOverlapping(p, patch))
  const out = isSky ? skyOver(view, patch, omen, now, isMoving, ground) : ground.slice()
  for (const tower of towers) paintLight(view, patch, tower, isMoving ? frameAt(now) : 0, art.sprites, out)
  if (foe !== null) paintFoe(view, patch, foe, now, isMoving, out)

  return out
}

/** The view the awakening is painted in: coarser on a large pane. */
function awakenView(art: Art, stage: Stage): View {
  const tile = tilesOf(art, stage, { kind: 'awaken', at: 0, seed: 0, from: 0, to: 0 })[0]

  return tile === undefined ? stage.view : viewFor(stage.view, tile)
}

const isSameView = (a: View, b: View): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Begins a new picture for an awakening that lights the windows `from` to `to`. What stands in it is what stands there now, whatever changes until it is ready. */
export function poseAwaken(stage: Stage, from: number, to: number): void {
  posed = { from, stage: { ...stage, lit: to, isMoving: false } }
  resetAwaken()
}

/** One more row of cells of that picture; true once all are made. A whole picture at once would hold up the session. In a pane of another size it begins anew. */
export function readyStep(art: Art, { view: seen }: Stage, now: number): boolean {
  if (posed === undefined) return true
  if (!isSameView(posed.stage.view, seen)) poseAwaken({ ...posed.stage, view: seen }, posed.from, posed.stage.lit)
  const { stage, from } = posed
  const view = awakenView(art, stage)
  const ready = readyFor(view) ?? beginReady(view)
  if (isReady(ready)) return true
  const patch = nextRow(ready)
  const row = (lit: number): Uint8Array => standing(art, stage, view, patch, freshGround(art, stage, view, patch, lit), now)
  const lit = row(stage.lit)
  addRow(ready, lit, from < stage.lit ? row(from) : lit)
  if (!isReady(ready)) return false
  addTitle(ready, art.titles?.[TITLES.indexOf('awaken')])

  return true
}

/** Whether a show can be painted here: an awakening only once its picture is ready for this size of pane. */
export function isShowReady(art: Art, stage: Stage, show: Show): boolean {
  const ready = show.kind === 'awaken' ? readyFor(awakenView(art, stage)) : undefined

  return show.kind !== 'awaken' || (ready !== undefined && isReady(ready))
}

/** The painting under a patch with `lit` window groups and the houses on it. */
function freshGround({ scene, sprites }: Art, stage: Stage, view: View, patch: Patch, lit: number): Uint8Array {
  const own = pixels.get(lit) ?? litPixels(scene, lit)
  pixels.set(lit, own)
  const ground = paintPatch(scene, own, view, patch)
  paintHouses(view, patch, stage.houses, sprites, ground)

  return ground
}

/** A tile's picture at `now`: every tile shows all that reaches into it, so tiles that overlap agree. */
export function paintTile(art: Art, stage: Stage, tile: Tile, now: number, show: Show | null): Rgba {
  keepFor(stage)
  const view = viewFor(stage.view, tile)
  const size = patchSize(view, tile.patch)
  const ready = tile.kind === 'show' && show?.kind === 'awaken' ? readyFor(view) : undefined
  if (show !== null && ready !== undefined && isReady(ready)) return { rgba: encode(paintAwaken(ready, show.seed, now - show.at)), ...size }
  const frame = tile.kind === 'village' || !stage.isMoving ? 0 : frameAt(now)
  const name = `${patchName(tile.patch)}@${frame}/${view.cellW}`
  const isKept = tile.kind === 'village' || (tile.kind === 'light' && !skyPatches(view, stage.omen).some(p => isOverlapping(p, tile.patch)))
  const kept = isKept ? frames.get(name) : undefined
  if (kept !== undefined) return { rgba: kept, ...size }
  const ms = show === null ? 0 : now - show.at
  const on: Stage = isKept ? { ...stage, omen: NO_OMEN, foe: null, isMoving: stage.isMoving && tile.kind !== 'village' } : stage
  const out = standing(art, on, view, tile.patch, startOf(art, stage, view, tile, show, ms), now)
  if (tile.kind === 'show' && show !== null) paintShow(art, view, tile.patch, show, ms, out)
  const rgba = encode(out)
  if (isKept) frames.set(name, rgba)

  return { rgba, ...size }
}

const isIn = (z: Zone, x: number, y: number, by = 0): boolean => x >= z.x0 - by && x <= z.x1 + by && y >= z.y0 - by && y <= z.y1 + by

/** What is under a point of the picture, in cells: a house, else a tower; '' for neither. */
export function zoneAt({ view, towers, houses }: Stage, x: number, y: number): string {
  const away = (z: Zone): number => Math.hypot(x - (z.x0 + z.x1) / 2, (y - (z.y0 + z.y1) / 2) * 2)
  const nearest = (zones: readonly Zone[]): Zone | undefined => [...zones].sort((a, b) => away(a) - away(b))[0]
  const house = nearest(houseZones(view, houses).filter(z => isIn(z, x, y, NEAR_CELLS)))
  // a tower far down its wall is less near than one whose top is beside the pointer: only the columns count
  const tower = [...towerZones(view, towers).filter(z => isIn(z, x, y))].sort((a, b) => Math.abs(x - (a.x0 + a.x1) / 2) - Math.abs(x - (b.x0 + b.x1) / 2))[0]

  return (house ?? tower)?.id ?? ''
}
