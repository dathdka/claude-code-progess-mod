import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { Knight, TaskStatus } from '../types'
import { SCENE_H, SCENE_W, encode } from './canvas'
import { FALLS_MS } from './champion'
import { FIRE_CUTS, FIREWORK_SIZE, HOUSE_CUTS, WINDOW_CUTS } from './cuts'
import { standOf } from './desktop'
import { fakeFigure, figureBytes } from './fakefigure'
import { FIGURES } from './figures'
import type { FigureName } from './figures'
import { essenceAt, newKnight } from './knight'
import { RISE_MS } from './rise'

const NOW = 1_700_000_000_000
const SOON = 1100
const PNG = 'iVBORw0KGgo='
const FILE = '/home/me/.local/share/task-progress/knight.json'
const PIXELS = encode(new Uint8Array(768 + SCENE_W * SCENE_H))
const PICTURES = encode(new Uint8Array([...HOUSE_CUTS, ...FIRE_CUTS, ...WINDOW_CUTS].reduce((sum, c) => sum + c.width * c.height * 4, FIREWORK_SIZE ** 2)))

type World = { files: Map<string, { text: string; version: number }>; figures: string[]; toasts: string[]; filled: string[]; box: string; focus: string; term: string; blits: number; isClosed: boolean; figureOf: (name: FigureName) => string }

/** The painting, the figures and a file system in memory: the knight's file is really read and written. */
function world(on: On, knight: Knight | undefined): World {
  const seen: World = { files: new Map(), figures: [], toasts: [], filled: [], box: '', focus: 'focused', term: 'xterm-ghostty', blits: 0, isClosed: false, figureOf: name => encode(new Uint8Array(figureBytes(name)).fill(255)) }
  let version = 1
  if (knight !== undefined) seen.files.set(FILE, { text: JSON.stringify(knight), version })
  const missing = () => ({ deny: 'ENOENT: no such file' })
  for (const event of ['ui.status', 'ui.log'] as const) on(event, () => ({ value: undefined }))
  on('ui.toast', (_$, e) => {
    seen.toasts.push(String((e as { text?: unknown }).text))

    return { value: undefined }
  })
  on('ui.message', () => ({}) as never)
  on('ui.blit', () => {
    seen.blits += 1

    return (seen.isClosed ? { value: { deny: 'no such picture' } } : { value: {} }) as never
  })
  on('env.get', (_$, e) => ({ value: ({ HOME: '/home/me', TERM: seen.term } as Record<string, string>)[e.name] }))
  on('state.get', { plugin: 'engine', key: 'cellPixels' }, () => ({ value: { value: { width: 10, height: 22 }, version: 1 } }) as never)
  on('state.get', { plugin: 'engine', key: 'focus' }, () => ({ value: { value: seen.focus, version: 1 } }) as never)
  on('session.id', () => ({ value: 'self' }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('command.register', () => ({ value: { isRegistered: true } }) as never)
  on('tool.register', () => ({ value: { isRegistered: true } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('session.usage', () => ({ value: {} }) as never)
  on('prompt.read', () => ({ value: { text: seen.box } }) as never)
  on('prompt.fill', (_$, e) => {
    seen.filled.push((e as { text: string }).text)

    return { isFilled: true } as never
  })
  on('fs.list', () => ({ value: [] }) as never)
  on('fs.read', (_$, e) => {
    const { path } = e as { path: string }
    const figure = /knights\/(.+)\.bin$/.exec(path)?.[1]
    if (figure !== undefined && figure in FIGURES) {
      seen.figures.push(figure)

      return { value: { base64: seen.figureOf(figure as FigureName) } } as never
    }
    if (path.endsWith('.png')) return { value: { base64: PNG } } as never
    if (path.endsWith('scene.bin')) return { value: { base64: PIXELS } } as never
    if (path.endsWith('sprites.bin')) return { value: { base64: PICTURES } } as never
    const file = seen.files.get(path)

    return (file === undefined ? missing() : { value: file.text }) as never
  })
  on('fs.stat', (_$, e) => {
    const file = seen.files.get((e as { path: string }).path)

    return (file === undefined ? missing() : { value: { kind: 'file', size: file.text.length, mtimeMs: NOW, isLink: false, version: file.version } }) as never
  })
  on('fs.write', (_$, e) => {
    const { path, text, options, ifVersion } = e as unknown as { path: string; text: string; options?: { ifVersion?: number }; ifVersion?: number }
    const wanted = options?.ifVersion ?? ifVersion
    const standing = seen.files.get(path)?.version ?? 0
    if (wanted !== undefined && wanted !== standing) return { value: { isSet: false, version: standing } } as never
    version += 1
    seen.files.set(path, { text, version })

    return { value: wanted === undefined ? undefined : { isSet: true, version } } as never
  })
  on('fs.remove', (_$, e) => {
    const { path } = e as { path: string }
    seen.files.delete(path)

    return { value: { isDeleted: true, version: 0 } } as never
  })
  on('fs.rename', (_$, e) => {
    const { from, to } = e as unknown as { from: string; to: string }
    const file = seen.files.get(from)
    if (file === undefined) return missing() as never
    seen.files.delete(from)
    seen.files.set(to, file)

    return { value: undefined } as never
  })
  on('process.run', () => ({ value: { stdout: '', stderr: '', exitCode: 1, isStdoutTruncated: false, isStderrTruncated: false } }))

  return seen
}

async function begin($: Engine, on: On, knight?: Knight, term = 'xterm-ghostty', isVaried = false) {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on, knight)
  seen.term = term
  if (isVaried) seen.figureOf = name => encode(new Uint8Array(figureBytes(name)).map((_, i) => (i % 4 === 3 ? 255 : (i * 31) % 251)))
  await $.session.start({ cwd: '/work', source: 'startup' } as never)
  await clock.settle()
  const mount = () => $.ui.mount({ plugin: 'task-progress', surface: 'terminal', component: 'Pane', props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns: 58, scroll: { bodyRows: 60 } } as never, requestId: 'task-progress' })
  const ui = await mount()
  await clock.settle()
  const pictures = async () => (await ui.findAll({ type: 'Image' })).map(i => String(i.key))
  const list = async (phases: Array<[string, number, number]>) => {
    const tasks = phases.flatMap(([parent, done, total]) => Array.from({ length: total }, (_, i) => ({ subject: `${parent}${i}`, parent, status: (i < done ? 'completed' : 'pending') as TaskStatus })))
    await $.tool.call({ tool: 'mcp__task-progress__progress', tasks } as never)
    await clock.settle()
  }
  const has = async (text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined

  return { clock, seen, ui, mount, pictures, list, has }
}
const at = (level: number, more: Partial<Knight> = {}): Knight => ({ ...newKnight(0), essence: essenceAt(level), ...more })

test('the knight of the file stands in the painting, its name under it, and has a tab', async ($, on) => {
  const { seen, ui, pictures, has } = await begin($, on, at(12, { line: 'tree', seen: ['tree-1', 'tree-2'] }))
  expect((await pictures()).includes('champion-left')).toBe(true)
  expect(seen.figures).toEqual(['tree-2'])
  expect(await has(/^Hóa Thân Cây Vàng bậc 2, cấp 12$/)).toBe(true)
  await ui.press({ key: 'tab-knight' })
  expect(await has(/^▸ Chia quân/)).toBe(true)
  expect((await pictures()).filter(k => k.startsWith('card-'))).toEqual(['card-tree-1', 'card-tree-2'])
  await ui.unmount()
})

test('in the desktop app the knight stands still on the painting, its press opens the tab, and the collection has its pictures', async ($, on) => {
  const { clock, ui: terminal } = await begin($, on, at(12, { line: 'tree', seen: ['tree-1', 'tree-2'] }), 'dumb')
  await terminal.unmount()
  const ui = await $.ui.mount({ plugin: 'task-progress', surface: 'desktop', component: 'Pane', props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns: 75, scroll: { bodyRows: 55 } } as never, requestId: 'task-progress' })
  await clock.settle()
  const images = async () => (await ui.findAll({ type: 'Image' })).map(i => String(i.key))
  expect(await images()).toEqual(['citadel', 'figure-knight'])
  const source = (await ui.find({ key: 'figure-knight' }))?.props.source as { rgba: string; width: number; height: number }
  expect(source.rgba.length).toBe(Math.ceil((source.width * source.height * 4) / 3) * 4)
  expect(await ui.find({ type: 'Text', text: /^Hóa Thân Cây Vàng bậc 2, cấp 12$/ })).toBeDefined()
  await ui.press({ key: 'figure' })
  await clock.settle()
  const cards = (await ui.findAll({ type: 'Image' })).filter(i => String(i.key).startsWith('card-'))
  expect(cards.map(i => [String(i.key), i.props.source])).toEqual([
    ['card-tree-1', { png: PNG }],
    ['card-tree-2', { png: PNG }],
  ])
  await ui.unmount()
})

test('every figure stands inside a painting of any size', () => {
  for (const [columns, rows] of [[30, 6], [75, 15], [135, 27], [200, 40]] as const) {
    for (const name of Object.keys(FIGURES) as FigureName[]) {
      const stand = standOf({ columns, rows }, { figure: fakeFigure(name), seat: name === 'boss' ? 'right' : 'left', strikeAt: 0, comesAt: 0, fallsAt: 0, glow: null })
      expect(stand.left + stand.columns).toBeLessThanOrEqual(columns)
      expect(stand.top + stand.rows).toBeLessThanOrEqual(rows)
    }
  }
})

test('without a file nobody stands there and there is no tab', async ($, on) => {
  const { ui, pictures } = await begin($, on)
  expect((await pictures()).includes('champion-left')).toBe(false)
  expect(await ui.find({ key: 'tab-knight' })).toBe(undefined)
  await ui.unmount()
})

test('an ability fills the prompt box, and never over what the user typed', async ($, on) => {
  const { seen, ui } = await begin($, on, at(12, { line: 'seraph' }))
  await ui.press({ key: 'tab-knight' })
  await ui.press({ key: 'knight-ability-weigh' })
  expect(seen.filled.length).toBe(1)
  seen.box = 'câu tôi đang gõ'
  await ui.press({ key: 'knight-ability-weigh' })
  expect(seen.filled.length).toBe(1)
  await ui.unmount()
})

test('a new stage is shown once, and the new figure stands from the middle of the light on', async ($, on) => {
  const rise = { id: 'rise-12-a', kind: 'rise' as const, line: 'dragon' as const, stage: 2, level: 12, at: 1 }
  const { clock, seen, ui, pictures } = await begin($, on, at(12, { line: 'dragon', reveals: [rise] }))
  expect(seen.figures).toEqual(['dragon-1'])
  await clock.advance(SOON)
  expect((await pictures()).includes('rise')).toBe(true)
  await clock.advance(RISE_MS + SOON)
  expect((await pictures()).includes('rise')).toBe(false)
  expect(seen.figures).toEqual(['dragon-1', 'dragon-2'])
  expect((JSON.parse(seen.files.get(FILE)?.text ?? '{}') as Knight).reveals).toEqual([])
  await ui.unmount()
})

test('a rise waits while nobody looks, and another window can still show it', async ($, on) => {
  const rise = { id: 'rise-12-a', kind: 'rise' as const, line: 'dragon' as const, stage: 2, level: 12, at: 1 }
  const { clock, seen, ui, pictures } = await begin($, on, at(12, { line: 'dragon' }))
  seen.focus = 'blurred'
  seen.files.set(FILE, { text: JSON.stringify(at(12, { line: 'dragon', reveals: [rise] })), version: 900 })
  await clock.advance(40_000)
  expect((await pictures()).includes('rise')).toBe(false)
  expect((JSON.parse(seen.files.get(FILE)?.text ?? '{}') as Knight).reveals.length).toBe(1)
  await ui.unmount()
})

test('the dragon of the last phase lands, falls, and leaves one seal', async ($, on) => {
  const { clock, seen, ui, pictures, list } = await begin($, on, at(3))
  await list([['A', 1, 2], ['B', 0, 2]])
  expect((await pictures()).includes('champion-right')).toBe(false)
  await list([['A', 2, 2], ['B', 0, 2]])
  await clock.advance(SOON)
  expect((await pictures()).includes('champion-right')).toBe(true)
  await list([['A', 2, 2], ['B', 2, 2]])
  await clock.advance(FALLS_MS + 2 * SOON)
  expect((await pictures()).includes('champion-right')).toBe(false)
  // at rest the clock runs fast; the deeds are written every half minute
  seen.focus = 'blurred'
  await clock.advance(31_000)
  const { seals, paid } = JSON.parse(seen.files.get(FILE)?.text ?? '{}') as Knight
  expect(Object.values(seals).reduce((a, b) => a + b, 0)).toBe(1)
  expect(paid.length).toBe(1)
  await ui.unmount()
})

test('a line is chosen with five seals by a press', async ($, on) => {
  const { clock, seen, ui } = await begin($, on, at(3, { seals: { tree: 6 } }))
  await ui.press({ key: 'tab-knight' })
  await ui.press({ key: 'knight-choose-tree' })
  await clock.advance(SOON)
  const { chosen, seals } = JSON.parse(seen.files.get(FILE)?.text ?? '{}') as Knight
  expect([chosen, seals.tree]).toEqual(['tree', 1])
  await ui.unmount()
})

const saved = (seen: World): Knight => JSON.parse(seen.files.get(FILE)?.text ?? '{}') as Knight
const RISE = { id: 'rise-12-a', kind: 'rise' as const, line: 'dragon' as const, stage: 2, level: 12, at: 1 }
const LEVEL = { id: 'level-12-a', kind: 'level' as const, line: 'dragon' as const, stage: 2, level: 12, at: 1 }

test('a terminal without pictures tells the news in words, and the file forgets them', async ($, on) => {
  const { clock, seen, ui } = await begin($, on, at(12, { line: 'dragon', reveals: [RISE, LEVEL] }), 'xterm-256color')
  await clock.advance(70_000)
  expect(saved(seen).reveals).toEqual([])
  expect(seen.toasts.some(t => t.includes('lên bậc 2'))).toBe(true)
  expect(seen.toasts.some(t => t.includes('lên cấp 12'))).toBe(true)
  await ui.unmount()
})

test('two big news at once are both told', async ($, on) => {
  const pact = { id: 'pact-5-a', kind: 'pact' as const, line: 'dragon' as const, stage: 1, level: 5, at: 1 }
  const { clock, seen, ui } = await begin($, on, at(12, { line: 'dragon', reveals: [pact, RISE] }))
  await clock.advance(2 * SOON)
  expect(seen.toasts.filter(t => t.includes('Khế ước') || t.includes('lên bậc')).length).toBe(2)
  await ui.unmount()
})

test('a rise stays in the file while another show plays', async ($, on) => {
  const { clock, seen, ui, pictures, list } = await begin($, on, at(12, { line: 'dragon' }))
  await list([['A', 0, 2], ['B', 0, 2]])
  await list([['A', 1, 2], ['B', 0, 2]])
  await clock.advance(SOON)
  expect((await pictures()).includes('ray')).toBe(true)
  seen.files.set(FILE, { text: JSON.stringify(at(12, { line: 'dragon', reveals: [RISE] })), version: 900 })
  await $.turn.complete({ answer: '', reason: 'answer' } as never).catch(() => undefined)
  expect(saved(seen).reveals.length).toBe(1)
  await ui.unmount()
})

test('a closed pane costs little, and one that comes back moves at once', async ($, on) => {
  // a figure whose frames differ: equal pictures are not sent again
  const { clock, seen, ui, mount } = await begin($, on, at(12, { line: 'dragon' }), undefined, true)
  await clock.advance(3000)
  expect(seen.blits).toBeGreaterThan(5)
  await ui.unmount()
  seen.isClosed = true
  await clock.advance(5000)
  const before = seen.blits
  await clock.advance(30_000)
  expect(seen.blits - before).toBeLessThan(60)
  seen.isClosed = false
  const again = await mount()
  const back = seen.blits
  await clock.advance(3000)
  expect(seen.blits - back).toBeGreaterThan(5)
  await again.unmount()
})

test('a knight leaves for the hall at the second press only', async ($, on) => {
  const { clock, seen, ui } = await begin($, on, at(30, { line: 'dragon' }))
  await ui.press({ key: 'tab-knight' })
  await ui.press({ key: 'knight-hall-now' })
  await clock.settle()
  expect(saved(seen).hall).toEqual([])
  await ui.press({ key: 'knight-hall-now' })
  await clock.settle()
  expect(saved(seen).hall.length).toBe(1)
  await ui.unmount()
})
