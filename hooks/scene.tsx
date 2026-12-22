import { read } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import { sceneCells } from './compositor'
import { MAX_SCENE_COLUMNS, sceneLayout } from './layout'
import { hasPictures, pictureFile, pictureLayout } from './picture'
import { WINDOWS } from './world'

/** The painting's size here, or undefined when this terminal shows no pictures, the pane is too small, or the terminal's facts cannot be read. */
async function pictureBox($: EngineInterface, available: number, bodyRows: number) {
  try {
    const [term, tmux, ssh] = await Promise.all([$.env.get('TERM'), $.env.get('TMUX'), $.env.get('SSH_CONNECTION')])
    if (!hasPictures({ term, tmux, ssh })) return undefined

    return pictureLayout(available, bodyRows, await read($, { plugin: 'engine', key: 'cellPixels' } as const))
  } catch {
    // the scene is decoration: the cell art stands in, and the task list is drawn either way
    return undefined
  }
}

/** The citadel with `lit` windows, and the rows it takes: the painting where the terminal shows pictures, else cell art, else nothing. */
export async function drawScene($: EngineInterface, e: RenderInput<'Pane'>, available: number, bodyRows: number, lit: number) {
  if (e.surface !== 'terminal') return { node: null, rows: 0 }
  const ui = $.ui.resolve(e)
  const { Box } = ui
  // an older Claude Code has no Image, or no Raster
  const Image = 'Image' in ui ? ui.Image : undefined
  const Raster = 'Raster' in ui ? ui.Raster : undefined
  const picture = Image === undefined ? undefined : await pictureBox($, available, bodyRows)
  if (Image !== undefined && picture !== undefined) {
    const node = (
      <Box width={Math.min(MAX_SCENE_COLUMNS, available)} justifyContent="center">
        <Image
          key="citadel"
          source={{ file: pictureFile($.plugin.root, lit), format: 'png' }}
          columns={picture.columns}
          rows={picture.rows}
          alt={`Citadel, ${lit} of ${WINDOWS.length} windows lit`}
        />
      </Box>
    )

    return { node, rows: picture.rows }
  }
  const layout = sceneLayout(available, bodyRows)
  if (Raster === undefined || layout === undefined) return { node: null, rows: 0 }
  const node = <Raster key="scene" columns={layout.columns} rows={layout.rows} cells={sceneCells(layout.columns, layout.firstRow, layout.rows, lit)} />

  return { node, rows: layout.rows }
}
