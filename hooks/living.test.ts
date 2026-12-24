import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { SCENE_H, SCENE_W, encode, toCells, viewOf } from './canvas'
import { FIRE_CUTS, FIREWORK_SIZE, HOUSE_CUTS, WINDOW_CUTS } from './cuts'
import { SEATS } from './towers'
import { housesOf } from './village'

const NOW = 1_700_000_000_000
const BOARD_MS = 120_000
const CELL = { width: 10, height: 22 }
const OPTIONS = { flowCommand: '~/bin/board', accounts: '~/.claude=A' }
/** One colour, no lit steps: enough to paint on. */
const PIXELS = encode(new Uint8Array(768 + SCENE_W * SCENE_H))
const PICTURES = encode(new Uint8Array([...HOUSE_CUTS, ...FIRE_CUTS, ...WINDOW_CUTS].reduce((sum, c) => sum + c.width * c.height * 4, FIREWORK_SIZE ** 2)))
const BUILT = [{ key: 'old-one', title: 'An old one', at: NOW - 1000, link: 'https://git.example/team/api/-/merge_requests/7' }]
const TASK = {
  key: 'a', name: 'a', title: 'Title of a', issue: '', step: 3, group: 'you', since: NOW - 86_400_000, status: 'On test', isStuck: false,
  trail: [{ name: 'Work', state: 'done', text: '', when: '' }, { name: 'Check', state: 'now', text: 'not checked', when: '' }], notes: [], links: ['https://git.example/team/api/-/merge_requests/12'], prompt: 'Check it on test', branches: [],
}

type Seen = { built: object[]; focus: string; blits: string[]; toasts: string[]; copied: string[]; box: string; hasPixels: boolean }

function world(on: On, term = 'xterm-ghostty'): Seen {
  const seen: Seen = { built: BUILT, focus: 'focused', blits: [], toasts: [], copied: [], box: '', hasPixels: true }
  const others = [{ id: 'w', pid: 2, name: 'Waiting one', status: 'idle' }, { id: 'b', pid: 3, name: 'Busy one', status: 'busy' }]
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.message', () => ({}) as never)
  on('ui.toast', (_$, e) => {
    seen.toasts.push(String((e as { text?: unknown }).text))

    return { value: undefined }
  })
  on('ui.blit', (_$, e) => {
    seen.blits.push((e as unknown as { key: string }).key)

    return { value: {} } as never
  })
  on('ui.copy', (_$, e) => {
    seen.copied.push((e as { text: string }).text)

    return { value: { isCopied: true } } as never
  })
  on('prompt.read', () => ({ value: { text: seen.box, cursor: 0 } }) as never)
  on('prompt.fill', (_$, e) => {
    seen.box = (e as { text: string }).text

    return { isFilled: true } as never
  })
  on('env.get', (_$, e) => ({ value: ({ HOME: '/home/me', TERM: term } as Record<string, string>)[e.name] }))
  on('state.get', { plugin: 'engine', key: 'cellPixels' }, () => ({ value: { value: CELL, version: 1 } }) as never)
  on('state.get', { plugin: 'engine', key: 'focus' }, () => ({ value: { value: seen.focus, version: 1 } }) as never)
  on('session.id', () => ({ value: 'self' }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('command.register', () => ({ value: { isRegistered: true } }) as never)
  on('tool.register', () => ({ value: { isRegistered: true } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('session.usage', () => ({ value: {} }) as never)
  on('fs.write', () => ({ value: undefined }) as never)
  on('fs.list', (_$, e) => ({ value: ['/home/me/.claude/sessions', '/home/me/.claude/task-progress'].includes((e as { path: string }).path) ? others.map(o => ({ name: `${o.id}.json`, kind: 'file', mtimeMs: NOW, size: 1 })) : [] }) as never)
  on('fs.read', (_$, e) => {
    const { path } = e as { path: string }
    if (path.endsWith('scene.bin')) return { value: { base64: seen.hasPixels ? PIXELS : 'AAAA' } } as never
    if (path.endsWith('sprites.bin')) return { value: { base64: PICTURES } } as never
    const found = others.find(o => path.endsWith(`/${o.id}.json`))
    if (found === undefined) return { value: '' } as never
    if (path.includes('/sessions/')) return { value: JSON.stringify({ sessionId: found.id, pid: found.pid, kind: 'interactive', status: found.status, name: found.name, statusUpdatedAt: NOW - 60_000, startedAt: NOW - 600_000, cwd: '/work' }) } as never

    return { value: JSON.stringify({ v: 1, sessionId: found.id, done: 1, total: 4, current: 'Part two', updatedAt: NOW - 60_000 }) } as never
  })
  on('process.run', () => ({ value: { stdout: JSON.stringify({ v: 1, at: NOW, problem: '', tasks: [TASK], counts: {}, news: {}, built: seen.built }), stderr: '', exitCode: 0, isStdoutTruncated: false, isStderrTruncated: false } }))

  return seen
}

const mountPane = ($: Engine, bodyRows = 50) =>
  $.ui.mount({ plugin: 'task-progress', surface: 'terminal', component: 'Pane', props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns: 58, scroll: { bodyRows } } as never, requestId: 'task-progress' })
type Pane = Awaited<ReturnType<typeof mountPane>>

async function begin($: Engine, on: On, term?: string, change: Partial<Seen> = {}) {
  const clock = mock.clock(on, { now: NOW })
  const seen = Object.assign(world(on, term), change)
  await $.session.start({ cwd: '/work', source: 'startup' } as never)
  await clock.settle()
  const ui = await mountPane($)
  await clock.settle()
  const point = async (type: string, at: { column: number; row: number }, button = '') => {
    await ui.pointer({ type, x: Math.floor(at.column), y: Math.floor(at.row), fine: { x: at.column, y: at.row }, ...(button === '' ? {} : { button }) } as never)
    await clock.settle()
  }

  return { clock, seen, ui, point }
}

const VIEW = viewOf(58, 11, CELL)
const pictures = async (ui: Pane) => (await ui.findAll({ type: 'Image' })).map(i => String(i.key))
const has = async (ui: Pane, text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined
/** Halfway down the first tower, which the waiting session gets. */
const TOWER = toCells(VIEW, SEATS[0]?.x ?? 0, (SEATS[0]?.y ?? 0) + 30)
const SKY = { column: 2, row: 2 }

test('the painting carries a light per session at work, the village, and a layer for the pointer', { options: OPTIONS }, async ($, on) => {
  const { ui } = await begin($, on)
  expect(await pictures(ui)).toEqual(['citadel', 'village', 'light-0', 'light-1'])
  expect((await ui.findAll({ type: 'Client' })).length).toBe(1)
  await ui.unmount()
})

test('without readable pixels, or without pictures, the pane is drawn as before', { options: OPTIONS }, async ($, on) => {
  const { ui } = await begin($, on, 'xterm-ghostty', { hasPixels: false })
  expect(await pictures(ui)).toEqual(['citadel'])
  expect((await ui.findAll({ type: 'Client' })).length).toBe(0)
  await ui.unmount()
})

test('a terminal without pictures gets the cell art alone', { options: OPTIONS }, async ($, on) => {
  const { clock, seen, ui } = await begin($, on, 'xterm-256color')
  expect(await pictures(ui)).toEqual([])
  await clock.advance(3000)
  expect(seen.blits).toEqual([])
  await ui.unmount()
})

test('the lights move while the window is looked at and rest while it is not', { options: OPTIONS }, async ($, on) => {
  const { clock, seen, ui } = await begin($, on)
  await clock.advance(2000)
  expect(new Set(seen.blits)).toEqual(new Set(['light-0', 'light-1']))
  seen.focus = 'blurred'
  await clock.advance(300)
  const count = seen.blits.length
  await clock.advance(3000)
  expect(seen.blits.length).toBe(count)
  seen.focus = 'focused'
  await clock.advance(2000)
  expect(seen.blits.length > count).toBe(true)
  await ui.unmount()
})

test('with the motion option off nothing moves', { options: { ...OPTIONS, isMotionOn: false } }, async ($, on) => {
  const { clock, seen, ui, point } = await begin($, on)
  await point('up', SKY, 'left')
  await clock.advance(3000)
  expect(seen.blits).toEqual([])
  expect(await pictures(ui)).toEqual(['citadel', 'village', 'light-0', 'light-1'])
  await ui.unmount()
})

test('the pointer on a tower tells of its session, a press fills the prompt box, and leaving ends it', { options: OPTIONS }, async ($, on) => {
  const { seen, ui, point } = await begin($, on)
  expect(await has(ui, /^Bấm để điền sẵn lệnh nhắn/)).toBe(false)
  await point('move', TOWER)
  expect(await has(ui, /^Bấm để điền sẵn lệnh nhắn/)).toBe(true)
  await point('up', TOWER, 'left')
  expect(seen.box).toBe('/task-progress-tell "Waiting one" ')
  await point('leave', TOWER)
  expect(await has(ui, /^Bấm để điền sẵn lệnh nhắn/)).toBe(false)
  await ui.unmount()
})

test('a house tells of its task and a press copies the request that is no longer on the board', { options: OPTIONS }, async ($, on) => {
  const { seen, ui, point } = await begin($, on)
  const lot = housesOf(BUILT)[0]?.lot ?? { x: 0, y: 0, width: 0, height: 0 }
  const house = toCells(VIEW, lot.x + lot.width / 2, lot.y + lot.height / 2)
  await point('move', house)
  expect(await has(ui, /^An old one/)).toBe(true)
  await point('up', house, 'left')
  expect(seen.copied).toEqual(['https://git.example/team/api/-/merge_requests/7'])
  await ui.unmount()
})

test('a house without a request says so, on its card and on a press', { options: OPTIONS }, async ($, on) => {
  const { seen, ui, point } = await begin($, on, 'xterm-ghostty', { built: [{ ...BUILT[0], link: '' }] })
  const lot = housesOf(BUILT)[0]?.lot ?? { x: 0, y: 0, width: 0, height: 0 }
  const house = toCells(VIEW, lot.x + lot.width / 2, lot.y + lot.height / 2)
  await point('move', house)
  expect(await has(ui, /^Không có link MR$/)).toBe(true)
  expect(await has(ui, /copy link MR$/)).toBe(false)
  await point('up', house, 'left')
  expect(seen.copied).toEqual([])
  expect(seen.toasts.at(-1)).toBe('Không có link MR của: An old one')
  await ui.unmount()
})

test('a task that newly reaches production gets one show', { options: OPTIONS }, async ($, on) => {
  const { clock, seen, ui } = await begin($, on)
  expect(seen.toasts.filter(t => t.startsWith('✦'))).toEqual([])
  // nobody looks while the board is read again: the show waits
  seen.focus = 'blurred'
  seen.built = [...BUILT, { key: 'new-one', title: 'A new one', at: NOW, link: '' }]
  await clock.advance(BOARD_MS + 3000)
  expect(seen.toasts.filter(t => t.startsWith('✦'))).toEqual([])
  seen.focus = 'focused'
  await clock.advance(1000)
  expect(seen.toasts.filter(t => t.startsWith('✦'))).toEqual(['✦ Đã lên master: A new one'])
  expect((await pictures(ui)).filter(k => k.startsWith('burst')).length).toBe(4)
  await ui.unmount()
})

test('a history read at once is no news', { options: OPTIONS }, async ($, on) => {
  const { clock, seen, ui } = await begin($, on)
  seen.built = Array.from({ length: 6 }, (_, i) => ({ key: `h${i}`, title: `H${i}`, at: NOW, link: '' }))
  seen.focus = 'blurred'
  await clock.advance(BOARD_MS + 1000)
  seen.focus = 'focused'
  await clock.advance(1000)
  expect(seen.toasts.filter(t => t.startsWith('✦'))).toEqual([])
  await ui.unmount()
})

test('a press on the sky fires the fireworks, which end', { options: OPTIONS }, async ($, on) => {
  const { clock, seen, ui, point } = await begin($, on)
  await point('up', SKY, 'left')
  expect((await pictures(ui)).filter(k => k.startsWith('burst')).length).toBe(4)
  await clock.advance(6000)
  expect((await pictures(ui)).filter(k => k.startsWith('burst'))).toEqual([])
  expect(seen.blits.includes('burst-0')).toBe(true)
  // the lights go on after it
  const lights = seen.blits.filter(k => k.startsWith('light')).length
  await clock.advance(1000)
  expect(seen.blits.filter(k => k.startsWith('light')).length > lights).toBe(true)
  await ui.unmount()
})

test('every session and task the pane names has a card hidden until the pointer comes', { options: OPTIONS }, async ($, on) => {
  const { ui } = await begin($, on)
  // the test kit does not tell a Box's hover, only that the card is hidden until then
  const cards = async () => (await ui.findAll({ type: 'Box' })).filter(b => (b.props as { display?: string }).display === 'none').length
  expect(await cards()).toBe(2)
  expect(await has(ui, /1 \/ 4 việc/)).toBe(true)
  await ui.press({ key: 'tab-flow' })
  expect(await cards()).toBe(1)
  expect(await has(ui, /^MR: api !12$/)).toBe(true)
  expect(await has(ui, /^Bước kế: Check it on test$/)).toBe(true)
  await ui.unmount()
})

test('a short pane without the advice has no cards', { options: OPTIONS }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  world(on)
  await $.session.start({ cwd: '/work', source: 'startup' } as never)
  await clock.settle()
  const ui = await mountPane($, 14)
  expect((await ui.findAll({ type: 'Box' })).some(b => (b.props as { display?: string }).display === 'none')).toBe(false)
  await ui.unmount()
})

test('the production row stands where the foe is named, and no other row moves', { options: { ...OPTIONS, prodPattern: 'db\\.example\\.com' } }, async ($, on) => {
  on('tool.check', () => ({ decision: 'allow' }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '', stderr: '' } }) as never)
  const { clock, ui } = await begin($, on)
  const steps = [['Schema', 'completed'], ['Schema', 'in_progress'], ['Wiring', 'pending']]
  await $.tool.call({ tool: 'mcp__task-progress__progress', tasks: steps.map(([parent, status], i) => ({ subject: `step ${i}`, status, parent })) } as never)
  const rows = async (): Promise<string[]> => {
    await clock.settle()
    await ui.redraw()

    return (await ui.findAll({ type: 'Text' })).map(t => String(t.text))
  }
  const before = await rows()
  await $.tool.call({ tool: 'Bash', command: 'curl -s http://db.example.com/health' } as never)
  const after = await rows()

  expect(after).toContain('PROD  đọc: curl')
  const gone = before.filter(t => !after.includes(t))
  expect(gone.join(' | ')).toContain('Schema')
  expect(after.length).toBe(before.length - gone.length + 1)
  await ui.unmount()
})
