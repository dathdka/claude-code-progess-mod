import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { sceneLayout } from './layout'
import { hasPictures, pictureLayout } from './picture'

const GHOSTTY = { TERM: 'xterm-ghostty' }
const CELL = { width: 10, height: 20 }
const HALF_DONE = [
  { content: 'a', status: 'completed', activeForm: 'A' },
  { content: 'b', status: 'in_progress', activeForm: 'B' },
] as const
const ALL_DONE = HALF_DONE.map(t => ({ ...t, status: 'completed' as const }))

function mockWorld(on: On, env: Record<string, string>, cell: { width: number; height: number } | undefined = CELL): void {
  mock.clock(on, { now: 1_700_000_000_000 })
  mock.env(on, env)
  on('ui.status', () => ({ value: undefined }))
  on('tool.call', { tool: 'TodoWrite' }, () => ({ result: { oldTodos: [], newTodos: [] } }))
  on('state.get', { plugin: 'engine', key: 'cellPixels' }, () => ({ value: { value: cell, version: 1 } }))
}

function mountPane($: Engine, props: Record<string, unknown> = {}, surface = 'terminal') {
  return $.ui.mount({
    plugin: 'task-progress',
    surface,
    component: 'Pane',
    props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns: 60, scroll: { bodyRows: 40 }, ...props },
    requestId: 'task-progress',
  } as never)
}

test('pictures need ghostty or kitty, on this machine and outside tmux', () => {
  expect(hasPictures({ term: 'xterm-ghostty', tmux: undefined, ssh: undefined })).toBe(true)
  expect(hasPictures({ term: 'xterm-kitty', tmux: undefined, ssh: undefined })).toBe(true)
  expect(hasPictures({ term: 'xterm-256color', tmux: undefined, ssh: undefined })).toBe(false)
  expect(hasPictures({ term: undefined, tmux: undefined, ssh: undefined })).toBe(false)
  expect(hasPictures({ term: 'xterm-ghostty', tmux: '/tmp/tmux-1000/default,1,0', ssh: undefined })).toBe(false)
  expect(hasPictures({ term: 'xterm-ghostty', tmux: undefined, ssh: '10.0.0.1 1 10.0.0.2 22' })).toBe(false)
})

test('the picture keeps its 5:2 shape in the cells of the terminal', () => {
  expect(pictureLayout(60, 40, CELL)).toEqual({ columns: 60, rows: 12 })
  expect(pictureLayout(140, 44, CELL)).toEqual({ columns: 80, rows: 16 })
  expect(pictureLayout(60, 40, { width: 12, height: 20 })).toEqual({ columns: 60, rows: 14 })
  expect(pictureLayout(60, 40, undefined)).toEqual({ columns: 60, rows: 12 })
  expect(pictureLayout(60, 40, { width: 0, height: 0 })).toEqual({ columns: 60, rows: 12 })
})

test('a tall pane lets the picture reach both edges of a wide one', () => {
  expect(pictureLayout(96, 48, CELL)).toEqual({ columns: 96, rows: 19 })
  expect(pictureLayout(140, 60, CELL)).toEqual({ columns: 96, rows: 19 })
})

test('the picture is taller than the cell-art scene only when 28 rows stay for the rest', () => {
  for (const width of [8, 10, 12, 16]) {
    for (let bodyRows = 23; bodyRows <= 60; bodyRows += 1) {
      const picture = pictureLayout(96, bodyRows, { width, height: 20 })
      const rows = picture?.rows ?? 0
      expect(rows <= (sceneLayout(96, bodyRows)?.rows ?? 0) || bodyRows - rows >= 28).toBe(true)
    }
  }
})

test('a short pane narrows the picture instead of squeezing it, a tiny one has none', () => {
  expect(pictureLayout(96, 25, CELL)).toEqual({ columns: 50, rows: 10 })
  expect(pictureLayout(96, 20, CELL)).toBeUndefined()
  expect(pictureLayout(20, 40, CELL)).toBeUndefined()
})

test('ghostty shows the painted citadel with the windows of the finished tasks', async ($, on) => {
  mockWorld(on, GHOSTTY)
  const ui = await mountPane($)
  const image = async () => (await ui.find({ type: 'Image' }))?.props as { source: { file: string; format: string }; columns: number; rows: number } | undefined
  expect((await image())?.source.file.endsWith('/assets/citadel/00.png')).toBe(true)
  expect((await image())?.source.format).toBe('png')
  expect([(await image())?.columns, (await image())?.rows]).toEqual([60, 12])
  expect(await ui.find({ type: 'Raster' })).toBeUndefined()

  await $.tool.call({ tool: 'TodoWrite', todos: [...HALF_DONE] })
  await ui.redraw()
  expect((await image())?.source.file.endsWith('/assets/citadel/08.png')).toBe(true)

  await $.tool.call({ tool: 'TodoWrite', todos: ALL_DONE })
  await ui.redraw()
  expect((await image())?.source.file.endsWith('/assets/citadel/16.png')).toBe(true)
  await ui.unmount()
})

test('the shape follows the cell size the terminal reports', async ($, on) => {
  mockWorld(on, GHOSTTY, { width: 12, height: 20 })
  const ui = await mountPane($)
  expect((await ui.find({ type: 'Image' }))?.props.rows).toBe(14)
  await ui.unmount()
})

for (const [name, env] of [
  ['another terminal', { TERM: 'xterm-256color' }],
  ['tmux', { ...GHOSTTY, TMUX: '/tmp/tmux-1000/default,1,0' }],
  ['ssh', { ...GHOSTTY, SSH_CONNECTION: '10.0.0.1 1 10.0.0.2 22' }],
] as const) {
  test(`${name} keeps the cell-art scene`, async ($, on) => {
    mockWorld(on, env)
    const ui = await mountPane($)
    expect(await ui.find({ type: 'Image' })).toBeUndefined()
    expect(await ui.find({ type: 'Raster' })).toBeDefined()
    await ui.unmount()
  })
}

test('a pane too narrow for the picture falls back to the cell-art scene', async ($, on) => {
  mockWorld(on, GHOSTTY)
  const ui = await mountPane($, { bodyColumns: 22 })
  expect(await ui.find({ type: 'Image' })).toBeUndefined()
  expect(await ui.find({ type: 'Raster' })).toBeDefined()
  await ui.unmount()
})

test('the desktop app gets no scene', async ($, on) => {
  mockWorld(on, GHOSTTY)
  const ui = await mountPane($, {}, 'desktop')
  expect(await ui.find({ type: 'Image' })).toBeUndefined()
  await ui.unmount()
})

test('an environment that cannot be read keeps the cell-art scene', async ($, on) => {
  mock.clock(on, { now: 1_700_000_000_000 })
  on('env.get', () => {
    throw new Error('no environment')
  })
  const ui = await mountPane($)
  expect(await ui.find({ type: 'Image' })).toBeUndefined()
  expect(await ui.find({ type: 'Raster' })).toBeDefined()
  await ui.unmount()
})
