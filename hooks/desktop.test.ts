import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const NOW = 1_700_000_000_000
const PNG = 'iVBORw0KGgo='

/** A list half done; `png` is what the painting's file holds, undefined when it cannot be read. */
async function begin($: Engine, on: On, png: string | undefined): Promise<string[]> {
  const read: string[] = []
  mock.clock(on, { now: NOW })
  // an app started from Ghostty has its TERM too
  on('env.get', (_$, e) => ({ value: (e as { name: string }).name === 'TERM' ? 'xterm-ghostty' : undefined }) as never)
  on('ui.status', () => ({ value: undefined }))
  on('fs.read', (_$, e) => {
    const { path } = e as { path: string }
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

test('the desktop app gets the painting as bytes, on its monospaced cells, with nothing that only a terminal draws', async ($, on) => {
  await begin($, on, PNG)
  const ui = await mountPane($, 'desktop')
  const images = await ui.findAll({ type: 'Image' })
  expect(images.map(i => i.props.source)).toEqual([{ png: PNG }])
  expect(await isMono(ui)).toBe(true)
  expect(await ui.find({ type: 'Client' })).toBeUndefined()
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
