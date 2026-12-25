import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import { DEFAULT_BODY_ROWS } from './layout'
import { pictureFile, pictureLayout } from './picture'
import type { PictureLimits } from './picture'
import type { Measure } from './ruler'
import { COLORS } from './style'
import { logOnce } from './watch'
import { WINDOWS } from './world'

/** The elements of the surface the pane is drawn on. */
type Ui = ReturnType<EngineInterface['ui']['resolve']>

const measureAtom = atom({ plugin: 'task-progress', key: 'deskMeasure' } as const, null as Measure | null)

/** The ruler's address in the pane. */
export const RULER_KEY = 'ruler'
/** A wide pane gets a wide painting: 255 columns are the most the app draws. */
const DESKTOP_LIMITS: PictureLimits = { columns: 255, rows: 40 }
/** No pane holds more rows; a measure above it is a mistake. */
const MAX_ROWS = 1000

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

async function paintingOf($: EngineInterface, lit: number): Promise<string | undefined> {
  const file = pictureFile($.plugin.root, lit)
  if (kept?.file === file) return kept.png
  try {
    const { base64 } = await $.fs.read(file, { as: 'bytes' })
    if (!base64) return undefined
    kept = { file, png: base64 }

    return base64
  } catch (error) {
    await logOnce($, 'could not read the painting for the desktop app', error)

    return undefined
  }
}

/** The painting in the desktop app: a still picture given as bytes, as the app opens no files. Undefined when the pane is too small or the picture cannot be read. */
export async function desktopScene($: EngineInterface, e: RenderInput<'Pane'>, available: number, bodyRows: number, lit: number) {
  if (e.surface !== 'desktop') return undefined
  const size = pictureLayout(available, bodyRows, undefined, DESKTOP_LIMITS)
  const png = size === undefined ? undefined : await paintingOf($, lit)
  if (size === undefined || png === undefined) return undefined
  const { Box, Image } = $.ui.resolve(e)
  const node = (
    <Box width={available} justifyContent="center" flexShrink={0}>
      <Image key="citadel" source={{ png }} columns={size.columns} rows={size.rows} alt={`Citadel, ${lit} of ${WINDOWS.length} windows lit`} />
    </Box>
  )

  return { node, rows: size.rows, living: undefined }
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

/** The pane's body in a frame as tall as the app's own, or taller when the body is, with the ruler in its left margin. */
export function desktopFrame($: EngineInterface, e: RenderInput<'Pane'>, body: RenderElement): RenderElement {
  if (e.surface !== 'desktop') return body
  const { Box, Client } = $.ui.resolve(e)
  const rows = frameRows(e)

  return (
    <Box flexDirection="column" backgroundColor={COLORS.card} minHeight={rows}>
      <Box mono flexDirection="column" flexGrow={1}>
        {body}
      </Box>
      <Box position="absolute" left={0} top={0} width={1} height={rows}>
        <Box mono width="100%" height="100%">
          <Client key={RULER_KEY} module="./ruler.tsx" props={{ of: rows }} width="100%" height="100%" />
        </Box>
      </Box>
    </Box>
  )
}
