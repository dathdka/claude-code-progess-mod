import { read } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import { sceneCells } from './compositor'
import { desktopScene } from './desktop'
import { MAX_SCENE_COLUMNS, sceneLayout } from './layout'
import { TOUCH_KEY, setStage, showsPictures } from './living'
import { pictureFile, pictureLayout } from './picture'
import { WINDOWS } from './world'

/** The painting's size here and the pixels of a cell, or undefined when this terminal shows no pictures, the pane is too small, or the terminal's facts cannot be read. */
async function pictureBox($: EngineInterface, available: number, bodyRows: number) {
  try {
    if (!(await showsPictures($))) return undefined
    const cell = await read($, { plugin: 'engine', key: 'cellPixels' } as const)
    const size = pictureLayout(available, bodyRows, cell)

    return size === undefined ? undefined : { size, cell }
  } catch {
    // the scene is decoration: the cell art stands in, and the task list is drawn either way
    return undefined
  }
}

/** The painting with its lights, houses and fireworks laid over it, and over all a clear layer that feels the pointer. */
async function drawPainting($: EngineInterface, e: RenderInput<'Pane'>, available: number, box: NonNullable<Awaited<ReturnType<typeof pictureBox>>>, lit: number, now: number) {
  if (e.surface !== 'terminal') return undefined
  const ui = $.ui.resolve(e)
  // an older Claude Code has no Image, or no Client
  if (!('Image' in ui)) return undefined
  const { Box, Image } = ui
  const Client = 'Client' in ui ? ui.Client : undefined
  const { size, cell } = box
  const living = Client === undefined || cell === undefined || cell.width <= 0 || cell.height <= 0 ? undefined : await setStage($, size, cell, lit, now)
  const node = (
    <Box width={Math.min(MAX_SCENE_COLUMNS, available)} justifyContent="center" flexShrink={0}>
      <Box width={size.columns} height={size.rows} flexShrink={0}>
        <Image
          key="citadel"
          source={{ file: pictureFile($.plugin.root, lit), format: 'png' }}
          columns={size.columns}
          rows={size.rows}
          alt={`Citadel, ${lit} of ${WINDOWS.length} windows lit`}
        />
        {(living?.tiles ?? []).map(t => (
          <Box position="absolute" left={t.patch.column} top={t.patch.row}>
            <Image key={t.key} source={{ rgba: t.rgba, width: t.width, height: t.height }} columns={t.patch.columns} rows={t.patch.rows} alt=" " />
          </Box>
        ))}
        {living !== undefined && Client !== undefined && (
          <Box position="absolute" left={0} top={0}>
            <Client key={TOUCH_KEY} module="./touch.tsx" props={{ columns: size.columns, rows: size.rows }} width={size.columns} height={size.rows} />
          </Box>
        )}
      </Box>
    </Box>
  )

  return { node, rows: size.rows, living }
}

/** The citadel with `lit` windows, and the rows it takes: the painting where the terminal shows pictures, else cell art, else nothing; in the desktop app the painting with SVGs that move over it. */
export async function drawScene($: EngineInterface, e: RenderInput<'Pane'>, available: number, bodyRows: number, lit: number, now: number) {
  if (e.surface !== 'terminal') return (await desktopScene($, e, available, bodyRows, lit, now)) ?? { node: null, rows: 0, living: undefined }
  const box = await pictureBox($, available, bodyRows)
  const painting = box === undefined ? undefined : await drawPainting($, e, available, box, lit, now)
  if (painting !== undefined) return painting
  const ui = $.ui.resolve(e)
  const Raster = 'Raster' in ui ? ui.Raster : undefined
  const layout = sceneLayout(available, bodyRows)
  if (Raster === undefined || layout === undefined) return { node: null, rows: 0, living: undefined }
  const node = <Raster key="scene" columns={layout.columns} rows={layout.rows} cells={sceneCells(layout.columns, layout.firstRow, layout.rows, lit)} />

  return { node, rows: layout.rows, living: undefined }
}
