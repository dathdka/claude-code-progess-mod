import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { encode } from './canvas'

const NOW = 1_700_000_000_000
const PNG = 'iVBORw0KGgo='

/** A list half done; `png` is what the painting's file holds, undefined when it cannot be read. */
async function begin($: Engine, on: On, png: string | undefined, pictures?: string): Promise<string[]> {
  const read: string[] = []
  mock.clock(on, { now: NOW })
  // an app started from Ghostty has its TERM too
  on('env.get', (_$, e) => ({ value: (e as { name: string }).name === 'TERM' ? 'xterm-ghostty' : undefined }) as never)
  on('ui.status', () => ({ value: undefined }))
  on('fs.read', (_$, e) => {
    const { path } = e as { path: string }
    if (pictures !== undefined && path.endsWith('pictures.json')) return { value: { base64: pictures } } as never
    if (!path.endsWith('.png')) return { value: '' } as never
    read.push(path)
    if (png === undefined) throw new Error('ENOENT')

    return { value: { base64: png } } as never
  })
  on('tool.call', { tool: 'TodoWrite' }, () => ({ result: { oldTodos: [], newTodos: [] } }))
  await $.tool.call({
    tool: 'TodoWrite',
    todos: [
      { content: 'Part one', status: 'completed', activeForm: 'Doing part one' },
      { content: 'Part two', status: 'in_progress', activeForm: 'Doing part two' },
    ],
  })

  return read
}

const mountPane = ($: Engine, surface: 'desktop' | 'terminal', bodyRows = 50) =>
  $.ui.mount({ plugin: 'task-progress', surface, component: 'Pane', props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns: 60, scroll: { bodyRows } } as never, requestId: 'task-progress' })
type Pane = Awaited<ReturnType<typeof mountPane>>

const levelButton = async (ui: Pane) => (await ui.findAll({ type: 'Button' })).find(b => String(b.key).startsWith('level-'))
const isMono = async (ui: Pane) => (await ui.findAll({ type: 'Box' })).some(b => b.props.mono === true)

test('the desktop app gets the painting as bytes, on its monospaced cells, with nothing over it that feels the pointer', async ($, on) => {
  await begin($, on, PNG)
  const ui = await mountPane($, 'desktop')
  const images = await ui.findAll({ type: 'Image' })
  expect(images.map(i => i.props.source)).toEqual([{ png: PNG }])
  expect(await isMono(ui)).toBe(true)
  expect((await ui.findAll({ type: 'Client' })).map(c => c.key)).toEqual(['ruler'])
  expect(await ui.find({ type: 'Raster' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /1 \/ 2/ })).toBeDefined()
  await ui.unmount()
})

test('the painting is read once while the same windows are lit', async ($, on) => {
  const read = await begin($, on, PNG)
  for (let i = 0; i < 2; i += 1) await (await mountPane($, 'desktop')).unmount()
  expect(read.length).toBe(1)
  expect(read[0]).toMatch(/citadel\/08\.png$/)
})

test('a painting that cannot be read, or a low pane, leaves the list alone', async ($, on) => {
  await begin($, on, undefined)
  for (const bodyRows of [50, 16]) {
    const ui = await mountPane($, 'desktop', bodyRows)
    expect(await ui.find({ type: 'Image' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /1 \/ 2/ })).toBeDefined()
    await ui.unmount()
  }
})

test('a button is a card without chrome in the desktop app, and stays bare text in a terminal', async ($, on) => {
  await begin($, on, PNG)
  const cardOf = async (surface: 'desktop' | 'terminal') => {
    const ui = await mountPane($, surface)
    const button = await levelButton(ui)
    const first = (button as unknown as { children?: ReadonlyArray<{ type?: string }> } | undefined)?.children?.[0]?.type
    const mono = await isMono(ui)
    await ui.unmount()

    return { first, mono }
  }
  expect(await cardOf('desktop')).toEqual({ first: 'Box', mono: true })
  expect(await cardOf('terminal')).toEqual({ first: 'Text', mono: false })
})

const size = (ui: Wide) => ui.find({ type: 'Image' }).then(i => ({ columns: i?.props.columns, rows: i?.props.rows }))
type Wide = Awaited<ReturnType<typeof mountWide>>
const mountWide = ($: Engine, bodyColumns: number, bodyRows = 44) =>
  $.ui.mount({ plugin: 'task-progress', surface: 'desktop', component: 'Pane', props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns, scroll: { bodyRows } } as never, requestId: 'task-progress' })
const listRow = (ui: Wide) => ui.find({ type: 'Text', text: /1 \/ 2/ })

test('the frame is as tall as the panel, and the ruler tells how many rows of the pane fit in it', async ($, on) => {
  await begin($, on, PNG)
  const ui = await mountWide($, 140)
  const before = await size(ui)
  expect((await ui.findAll({ type: 'Box' })).some(b => b.props.minHeight === 44)).toBe(true)
  await ui.resize({ columns: 1, rows: 55 })
  const after = await size(ui)
  expect(Number(after.rows)).toBeGreaterThan(Number(before.rows))
  expect(after.rows).toBe(27)
  expect(await listRow(ui)).toBeDefined()
  await ui.unmount()
})

test('a panel dragged wider gives the painting and the rows more columns, past the widest a terminal gets', async ($, on) => {
  await begin($, on, PNG)
  const widths: number[] = []
  for (const columns of [60, 100, 140]) {
    const ui = await mountWide($, columns, 80)
    widths.push(Number((await size(ui)).columns))
    await ui.unmount()
  }
  expect(widths).toEqual([60, 100, 140])
})

test('a size that is not one is not taken', async ($, on) => {
  await begin($, on, PNG)
  const ui = await mountWide($, 140)
  const before = await size(ui)
  for (const data of [null, { of: 44, rows: 0 }, { of: 44, rows: 1.5 }, { of: 44, rows: 1e9 }, { rows: 55 }]) await ui.post(data as never)
  expect(await size(ui)).toEqual(before)
  await ui.unmount()
})

/** What assets/desk/pictures.json holds, with nothing in the pictures. */
const PICTURES = encode(new TextEncoder().encode(JSON.stringify({ sheets: {}, houses: [], fires: [], windows: [], bursts: [], titles: [], targets: [] })))

test('a press on the sky of the painting plays fireworks as an Svg over it, and the same markup is kept while they last', async ($, on) => {
  on('ui.message', () => ({}) as never)
  on('state.get', { plugin: 'engine', key: 'focus' }, () => ({ value: { value: 'focused', version: 1 } }) as never)
  await begin($, on, PNG, PICTURES)
  const ui = await mountPane($, 'desktop')
  const shows = async () => (await ui.findAll({ type: 'Svg' })).filter(s => s.props.alt === 'Màn diễn').map(s => s.props.source)
  expect(await shows()).toEqual([])
  await ui.post({ type: 'up', x: 30, y: 1, button: 'left', isMotionReduced: false } as never, { in: 'touch' })
  const first = await shows()
  expect(first.length).toBe(1)
  await ui.redraw()
  expect(await shows()).toEqual(first)
  await ui.unmount()
})

test('the content is outside the monospaced part, what is done is only counted, and a bar has a segment per task', async ($, on) => {
  await begin($, on, PNG)
  const textIn = async (surface: 'desktop' | 'terminal') => {
    const ui = await mountPane($, surface)
    const found = [(await ui.find({ type: 'Text', text: /Part one/ })) !== undefined, (await ui.find({ type: 'Text', text: /Doing part two|Part two/ })) !== undefined]
    const bar = (await ui.findAll({ type: 'Svg' })).find(s => s.props.alt === '1 / 2 việc xong')
    await ui.unmount()

    return { found, segments: String(bar?.props.source ?? '').split('<rect').length - 1 }
  }
  expect(await textIn('desktop')).toEqual({ found: [false, true], segments: 2 })
  expect(await textIn('terminal')).toEqual({ found: [true, true], segments: 0 })
})
