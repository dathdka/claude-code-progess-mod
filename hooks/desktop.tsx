import type { EngineInterface, RenderInput } from 'claude-code'

import { MAX_SCENE_COLUMNS } from './layout'
import { pictureFile, pictureLayout } from './picture'
import { logOnce } from './watch'
import { WINDOWS } from './world'

/** The elements of the surface the pane is drawn on. */
type Ui = ReturnType<EngineInterface['ui']['resolve']>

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
  const size = pictureLayout(available, bodyRows, undefined)
  const png = size === undefined ? undefined : await paintingOf($, lit)
  if (size === undefined || png === undefined) return undefined
  const { Box, Image } = $.ui.resolve(e)
  const node = (
    <Box width={Math.min(MAX_SCENE_COLUMNS, available)} justifyContent="center" flexShrink={0}>
      <Image key="citadel" source={{ png }} columns={size.columns} rows={size.rows} alt={`Citadel, ${lit} of ${WINDOWS.length} windows lit`} />
    </Box>
  )

  return { node, rows: size.rows, living: undefined }
}
