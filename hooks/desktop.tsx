import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import { decode, encode, toCells, viewOf } from './canvas'
import { placeOf } from './champion'
import type { Champion } from './champion'
import { championsNow } from './champions'
import type { SheetKind } from './deskfigures'
import { castleLayer, layersOf } from './deskmotion'
import type { DeskPictures, Layer } from './deskmotion'
import { FIGURES } from './figures'
import { DEFAULT_BODY_ROWS } from './layout'
import { TOUCH_KEY, redrawDeskAt, setDeskStage } from './living'
import type { Living } from './living'
import { pictureFile, pictureLayout } from './picture'
import type { PictureLimits } from './picture'
import { showView } from './planstate'
import type { Measure } from './ruler'
import { DRAGON_ID, KNIGHT_ID } from './stage'
import type { Stage } from './stage'
import { COLORS } from './style'
import { logOnce } from './watch'
import { WINDOWS } from './world'

/** Whether the desktop app is where this session draws, and no terminal does; false when it cannot be told. */
export async function isInAppOnly($: EngineInterface): Promise<boolean> {
  try {
    const surfaces = await $.session.surfaces()

    return surfaces.includes('desktop') && !surfaces.includes('terminal')
  } catch (error) {
    await logOnce($, 'could not read where the session draws', error)

    return false
  }
}

/** The elements of the surface the pane is drawn on. */
type Ui = ReturnType<EngineInterface['ui']['resolve']>

const measureAtom = atom({ plugin: 'task-progress', key: 'deskMeasure' } as const, null as Measure | null)

/** The ruler's address in the pane. */
export const RULER_KEY = 'ruler'
/** A wide pane gets a wide painting: 255 columns are the most the app draws. */
const DESKTOP_LIMITS: PictureLimits = { columns: 255, rows: 40 }
/** No pane holds more rows; a measure above it is a mistake. */
const MAX_ROWS = 1000

/** The shape of the app's monospaced cell: only its proportions count here. */
const CELL = { width: 1, height: 2 }
/** The same as the app was measured to have it: the painting fills its box from side to side, and the pointer is told in cells. */
const POINTER_CELL = { width: 43, height: 100 }
const DESK_DIR = 'assets/desk'

/** The last painting read: a pane draws again far more often than another window lights. */
let kept: { file: string; png: string } | undefined

/**
 * The elements the pane is built of. The desktop app draws a plain Button of text with a native button around it, which breaks a pane laid out in
 * rows of text; around a card, which is what a Box inside makes of it, it draws none. Elsewhere the elements are the surface's own.
 */
export function paneUi($: EngineInterface, e: RenderInput<'Pane'>): Ui {
  const ui = $.ui.resolve(e)
  if (e.surface !== 'desktop') return ui
  const { Box, Button } = ui
  const CardButton: Ui['Button'] = ({ children, ...props }) => (
    <Button {...props}>
      <Box flexDirection="column">{children}</Box>
    </Button>
  )

  return { ...ui, Button: CardButton }
}

/** The small pictures of the knight's collection, by their files. */
const cards = new Map<string, string>()

/** A picture's file as base64; undefined when it cannot be read. */
async function bytesOf($: EngineInterface, file: string): Promise<string | undefined> {
  try {
    const { base64 } = await $.fs.read(file, { as: 'bytes' })

    return base64 || undefined
  } catch (error) {
    await logOnce($, 'could not read a picture for the desktop app', error)

    return undefined
  }
}

async function paintingOf($: EngineInterface, lit: number): Promise<string | undefined> {
  const file = pictureFile($.plugin.root, lit)
  if (kept?.file === file) return kept.png
  const png = await bytesOf($, file)
  if (png !== undefined) kept = { file, png }

  return png
}

/** The pictures of `files` that can be read, for the knight's collection. */
export async function cardsOf($: EngineInterface, files: readonly string[]): Promise<ReadonlyMap<string, string>> {
  for (const file of files) {
    const png = cards.get(file) ?? (await bytesOf($, file))
    if (png !== undefined) cards.set(file, png)
  }

  return cards
}

/** Where a figure stands on a painting of this size, in whole cells: its feet keep their row, and it is centred over its place. */
export function standOf(size: { columns: number; rows: number }, champion: Champion): { left: number; top: number; columns: number; rows: number } {
  const view = viewOf(size.columns, size.rows, CELL)
  const { x, y, width, height } = placeOf(champion)
  const from = toCells(view, x, y)
  const to = toCells(view, x + width, y + height)
  const rows = Math.max(1, Math.round(to.row - from.row))
  // a column to spare: the height decides how large the picture is drawn
  const columns = Math.ceil(to.column - from.column) + 1

  return { left: Math.max(0, Math.round((from.column + to.column - columns) / 2)), top: Math.max(0, Math.round(to.row) - rows), columns, rows }
}

/** The knight, whose press opens its tab, and the dragon of the last phase, standing still on the painting. */
async function figuresOn($: EngineInterface, e: RenderInput<'Pane'>, size: { columns: number; rows: number }) {
  if (e.surface !== 'desktop') return []
  const { Box, Button, Image } = $.ui.resolve(e)

  return (await championsNow($)).map(champion => {
    const { left, top, columns, rows } = standOf(size, champion)
    const { width, height } = FIGURES[champion.figure.name]
    const isKnight = champion.seat === 'left'
    const alt = isKnight ? 'Hiệp sĩ' : 'Rồng'
    const picture = <Image key={`figure-${isKnight ? KNIGHT_ID : DRAGON_ID}`} source={{ rgba: encode(champion.figure.rgba), width, height }} columns={columns} rows={rows} alt={alt} />

    return (
      <Box position="absolute" left={left} top={top} width={columns} height={rows}>
        {isKnight ? (
          <Button key="figure" plain label={alt} onPress={() => showView($, 'knight')}>
            <Box width={columns} height={rows}>
              {picture}
            </Box>
          </Button>
        ) : (
          picture
        )}
      </Box>
    )
  })
}

/** The small pictures the painting's animations are made of, once they were read. */
let pictures: DeskPictures | undefined
async function picturesOf($: EngineInterface): Promise<DeskPictures | undefined> {
  if (pictures !== undefined) return pictures
  try {
    const { base64 } = await $.fs.read(`${$.plugin.root}/${DESK_DIR}/pictures.json`, { as: 'bytes' })
    pictures = JSON.parse(new TextDecoder().decode(decode(base64 ?? ''))) as DeskPictures
  } catch (error) {
    await logOnce($, 'could not read the pictures that move in the desktop app', error)
  }

  return pictures
}

/** The sheets of the figures that stand now, by their files: another figure or another blow lets the others go. */
let sheets = new Map<string, string>()
const sheetFiles = (root: string, small: DeskPictures, name: string, kind: SheetKind): string[] => Array.from({ length: small.sheets[`${name}-${kind}`] ?? 0 }, (_, i) => `${root}/${DESK_DIR}/${name}-${kind}-${i}.avif`)

/** The parts of a sheet when all of them were read. */
function partsOf(files: readonly string[]): string[] | undefined {
  const parts = files.flatMap(file => sheets.get(file) ?? [])

  return parts.length === 0 || parts.length < files.length ? undefined : parts
}

/** The fine painting read last. */
let castle: { file: string; avif: string } | undefined
async function castleOf($: EngineInterface, lit: number): Promise<string | undefined> {
  const file = `${$.plugin.root}/${DESK_DIR}/castle-${String(lit).padStart(2, '0')}.avif`
  if (castle?.file === file) return castle.avif
  const avif = await bytesOf($, file)
  if (avif !== undefined) castle = { file, avif }

  return avif
}

/** Reads the sheets the figures need now, and those of a blow, which has no time to wait for them. */
async function readSheets($: EngineInterface, small: DeskPictures, stage: Stage): Promise<void> {
  const kinds: readonly SheetKind[] = stage.isMoving ? ['idle', 'strike', 'fade'] : ['idle']
  const files = stage.champions.flatMap(({ seat, figure }) => kinds.filter(kind => kind !== 'fade' || seat === 'right').flatMap(kind => sheetFiles($.plugin.root, small, figure.name, kind)))
  const read = await Promise.all(files.map(async file => [file, sheets.get(file) ?? (await bytesOf($, file))] as const))
  sheets = new Map(read.flatMap(([file, data]) => (data === undefined ? [] : [[file, data] as const])))
}

/** The markup of each layer as it was first made: the same one again lets its animations run on. */
let drawn = new Map<string, { name: string; source: string }>()
function sourcesOf(layers: readonly Layer[], now: number): Array<{ slot: string; alt: string; source: string }> {
  drawn = new Map(layers.map(({ slot, name, make }) => {
    const last = drawn.get(slot)

    return [slot, last?.name === name ? last : { name, source: make(now) }]
  }))

  return layers.map(({ slot, alt }) => ({ slot, alt, source: drawn.get(slot)?.source ?? '' }))
}

/** What moves over the painting, each layer an SVG as wide as the painting, and over all a clear one that feels the pointer. */
async function motionOn($: EngineInterface, e: RenderInput<'Pane'>, size: { columns: number; rows: number }, lit: number, now: number) {
  if (e.surface !== 'desktop') return undefined
  const small = await picturesOf($)
  if (small === undefined) return undefined
  const { stage, show, lit: shown, changesAt } = await setDeskStage($, size, POINTER_CELL, lit, now)
  await readSheets($, small, stage)
  const avif = await castleOf($, shown)
  const { layers, changesAt: endsAt } = layersOf(stage, show, small, now, (name, kind) => partsOf(sheetFiles($.plugin.root, small, name, kind)))
  redrawDeskAt([changesAt, endsAt])
  const { Box, Client, Svg } = $.ui.resolve(e)
  const nodes = [
    ...sourcesOf(avif === undefined ? layers : [castleLayer(shown, avif), ...layers], now).map(({ slot, alt, source }) => (
      <Box key={`layer-${slot}`} position="absolute" left={0} top={0} width="100%" height={size.rows} justifyContent="center" alignItems="center">
        <Svg source={source} alt={alt} />
      </Box>
    )),
    <Box position="absolute" left={0} top={0} width={size.columns} height={size.rows}>
      <Client key={TOUCH_KEY} module="./touch.tsx" props={{ columns: size.columns, rows: size.rows }} width={size.columns} height={size.rows} />
    </Box>,
  ]

  return { nodes, lit: shown, isPainted: avif !== undefined, living: { stage, tiles: [] } satisfies Living }
}

/** The painting in the desktop app: a picture given as bytes, as the app opens no files, with all that moves over it. Without the pictures for that the knight and the dragon stand still on it. Undefined when the pane is too small or the painting cannot be read. */
export async function desktopScene($: EngineInterface, e: RenderInput<'Pane'>, available: number, bodyRows: number, lit: number, now: number) {
  if (e.surface !== 'desktop') return undefined
  const size = pictureLayout(available, bodyRows, undefined, DESKTOP_LIMITS)
  if (size === undefined) return undefined
  const motion = await motionOn($, e, size, lit, now)
  const shown = motion?.lit ?? lit
  // the picture a terminal gets stands in for the fine one
  const png = motion?.isPainted === true ? undefined : await paintingOf($, shown)
  if (png === undefined && motion?.isPainted !== true) return undefined
  const { Box, Image } = $.ui.resolve(e)
  // the panel is a little wider than the whole cells it holds: the fine painting, which the app scales, takes that too
  const isEdgeToEdge = motion?.isPainted === true && size.columns >= available
  const node = (
    <Box width="100%" justifyContent="center" flexShrink={0}>
      <Box width={isEdgeToEdge ? '100%' : size.columns} height={size.rows} flexShrink={0}>
        {png !== undefined && <Image key="citadel" source={{ png }} columns={size.columns} rows={size.rows} alt={`Citadel, ${shown} of ${WINDOWS.length} windows lit`} />}
        {motion?.nodes ?? (await figuresOn($, e, size))}
      </Box>
    </Box>
  )

  return { node, rows: size.rows, living: motion?.living }
}

const isMeasure = (data: unknown): data is Measure => {
  const { of, rows } = (data ?? {}) as Partial<Measure>

  return [of, rows].every(n => typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= MAX_ROWS)
}

/** The ruler told a size. The state is written only when it is another one, as each write redraws the pane. */
export async function measured($: EngineInterface, data: unknown): Promise<void> {
  if (!isMeasure(data)) return
  const { of, rows } = data
  await update($, measureAtom, last => (last?.of === of && last.rows === rows ? last : { of, rows }))
}

const frameRows = (e: RenderInput<'Pane'>): number => e.props.scroll?.bodyRows ?? DEFAULT_BODY_ROWS

/** The monospaced rows the pane holds. The app counts the pane's rows in its own taller text, so fewer than fit; until the ruler has told, those are used. */
export async function desktopRows($: EngineInterface, e: RenderInput<'Pane'>): Promise<number> {
  const rows = frameRows(e)
  const measure = await read($, measureAtom)
  if (measure === null) return rows

  return Math.max(1, measure.of === rows ? measure.rows : Math.floor((rows * measure.rows) / measure.of))
}

/** The pane in a frame as tall as the app's own, or taller when it holds more: the painting, on monospaced cells, with the `cards` that open over its foot, the content under it in the app's own face, and the ruler in the left margin. */
export function desktopFrame($: EngineInterface, e: RenderInput<'Pane'>, painting: RenderElement | null, cards: readonly RenderElement[], content: RenderElement): RenderElement {
  if (e.surface !== 'desktop') return content
  const { Box, Client } = $.ui.resolve(e)
  const rows = frameRows(e)

  return (
    <Box flexDirection="column" backgroundColor={COLORS.card} minHeight={rows}>
      {painting !== null && (
        <Box flexDirection="column" flexShrink={0}>
          <Box mono flexDirection="column">
            {painting}
          </Box>
          {cards}
        </Box>
      )}
      {content}
      <Box position="absolute" left={0} top={0} width={1} height={rows}>
        <Box mono width="100%" height="100%">
          <Client key={RULER_KEY} module="./ruler.tsx" props={{ of: rows }} width="100%" height="100%" />
        </Box>
      </Box>
    </Box>
  )
}
