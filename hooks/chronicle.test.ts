import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { Chronicle } from '../types'
import { SCENE_H, SCENE_W, encode } from './canvas'
import { FIRE_CUTS, FIREWORK_SIZE, HOUSE_CUTS, WINDOW_CUTS } from './cuts'
import { HOLD_MS, IDLE, LOAD_MS, PLAY_MS, captionText, parseTimeline, phaseOf, stepAt } from './chronicle'

const NOW = 1_700_000_000_000
const step = (lit: number, tools: number) => ({ t: 1, label: `${tools}h`, lit, prompts: 1, tools, edits: 2, commits: 3, tasks: 4, tokens: 5, agents: 6 })
const TIMELINE = JSON.stringify({ v: 1, range: 'day', steps: [step(0, 1), step(8, 2), step(16, 9)] })
const playing: Chronicle = { state: 'playing', range: 'day', steps: [step(0, 1), step(8, 2), step(16, 9)], startedAt: NOW }

test('a timeline is read, and anything else is refused', () => {
  expect(parseTimeline(TIMELINE)?.map(s => s.lit)).toEqual([0, 8, 16])
  for (const bad of ['', 'no', '[]', '{"v":2,"steps":[]}', '{"v":1,"steps":[]}', '{"v":1,"steps":[{"lit":"3"}]}']) expect(parseTimeline(bad)).toBeUndefined()
  expect(parseTimeline(JSON.stringify({ v: 1, steps: [step(99, 1)] }))?.[0]?.lit).toBe(16)
})

test('the step follows the time, the last one stands a while, then it is over', () => {
  expect(stepAt(playing, NOW)?.tools).toBe(1)
  expect(stepAt(playing, NOW + PLAY_MS / 2)?.tools).toBe(2)
  expect(stepAt(playing, NOW + PLAY_MS + HOLD_MS - 1)?.tools).toBe(9)
  expect(stepAt(playing, NOW + PLAY_MS + HOLD_MS)).toBeUndefined()
  expect(stepAt(IDLE, NOW)).toBeUndefined()
})

test('a load nobody finished expires, as after a reload', () => {
  const loading: Chronicle = { ...playing, state: 'loading', steps: [] }
  expect(phaseOf(loading, NOW + 1000)).toBe('loading')
  expect(phaseOf(loading, NOW + LOAD_MS + 1)).toBe('idle')
  expect(phaseOf(playing, NOW + PLAY_MS + HOLD_MS)).toBe('idle')
})

test('the caption has the time and the sums, cut to the width', () => {
  expect(captionText(step(1, 7), 80)).toBe('7h · 7 lệnh · 3 commit · 4 việc xong · 2 lần sửa')
  // a sum that does not fit is left out whole
  expect(captionText(step(1, 7), 25)).toBe('7h · 7 lệnh · 3 commit')
  expect(captionText({ ...step(1, 7), label: '10/12/2026' }, 6)).toHaveLength(6)
})

type Seen = { runs: string[][]; toasts: string[]; redraws: number; answer: () => { stdout: string; exitCode: number } | Promise<{ stdout: string; exitCode: number }> }
function world(on: On, term?: string): Seen {
  const seen: Seen = { runs: [], toasts: [], redraws: 0, answer: () => ({ stdout: TIMELINE, exitCode: 0 }) }
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', (_$, e) => {
    seen.toasts.push(JSON.stringify(e))

    return { value: undefined }
  })
  on('ui.invalidate', () => {
    seen.redraws += 1

    return { value: undefined } as never
  })
  on('env.get', (_$, e) => ({ value: e.name === 'HOME' ? '/home/me' : e.name === 'TERM' ? term : undefined }))
  on('session.id', () => ({ value: 'self' }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('command.register', () => ({ value: { isRegistered: true } }) as never)
  on('tool.register', () => ({ value: { isRegistered: true } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('session.usage', () => ({ value: {} }) as never)
  on('fs.write', () => ({ value: undefined }) as never)
  on('fs.list', () => ({ value: [] }) as never)
  on('process.run', async (_$, e) => {
    const argv = [...e.argv]
    if (!argv.some(a => a.endsWith('tools/chronicle.py'))) return { value: { stdout: '', stderr: '', exitCode: 0, isStdoutTruncated: false, isStderrTruncated: false } }
    seen.runs.push(argv)

    return { value: { ...(await seen.answer()), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  return seen
}
const mountPane = ($: Engine, bodyRows = 50) =>
  $.ui.mount({ plugin: 'task-progress', surface: 'terminal', component: 'Pane', props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns: 80, scroll: { bodyRows } } as never, requestId: 'task-progress' })
async function begin($: Engine, on: On, term?: string) {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on, term)
  await $.session.start({ cwd: '/work', source: 'startup' } as never)
  await clock.settle()

  return { clock, seen }
}
const command = ($: Engine, args: string) => $.command.run({ command: 'task-progress-chronicle', args } as never)

test('a press plays the day in the painting and ends by itself', async ($, on) => {
  const { clock, seen } = await begin($, on)
  const ui = await mountPane($)
  const cells = async () => (await ui.find({ type: 'Raster' }))?.props.cells
  const atRest = await cells()
  await ui.press({ key: 'chronicle-day' })
  await clock.settle()
  expect(seen.runs[0]).toContain('timeline')
  expect(seen.runs[0]).toContain('/home/me/.claude/projects')
  expect(seen.runs[0]).toContain('/home/me/.claude-b/projects')
  expect(seen.runs[0]).toContain('/home/me/.claude/task-progress/chronicle.index')
  expect(await ui.find({ type: 'Text', text: /1h · 1 lệnh/ })).toBeDefined()
  await clock.advance(PLAY_MS / 2)
  expect(await ui.find({ type: 'Text', text: /2h · 2 lệnh/ })).toBeDefined()
  expect(await cells()).not.toBe(atRest)
  await clock.advance(PLAY_MS)
  expect(await ui.find({ type: 'Text', text: /lệnh/ })).toBeUndefined()
  expect(await cells()).toBe(atRest)
  expect(seen.toasts).toEqual([])
  await ui.unmount()
})

test('a second press stops it', async ($, on) => {
  const { clock } = await begin($, on)
  const ui = await mountPane($)
  await ui.press({ key: 'chronicle-day' })
  await clock.settle()
  expect(await ui.find({ type: 'Text', text: /1 lệnh/ })).toBeDefined()
  await ui.press({ key: 'chronicle-day' })
  await clock.settle()
  expect(await ui.find({ type: 'Text', text: /1 lệnh/ })).toBeUndefined()
  await ui.unmount()
})

const PIXELS = encode(new Uint8Array(768 + SCENE_W * SCENE_H))
const PICTURES = encode(new Uint8Array([...HOUSE_CUTS, ...FIRE_CUTS, ...WINDOW_CUTS].reduce((sum, c) => sum + c.width * c.height * 4, FIREWORK_SIZE ** 2)))

test('in the painting a replay lights the windows of its steps and starts no castle show', async ($, on) => {
  on('state.get', { plugin: 'engine', key: 'cellPixels' }, () => ({ value: { value: { width: 10, height: 22 }, version: 1 } }) as never)
  on('state.get', { plugin: 'engine', key: 'focus' }, () => ({ value: { value: 'focused', version: 1 } }) as never)
  on('ui.blit', () => ({ value: {} }) as never)
  on('fs.read', (_$, e) => {
    const { path } = e as { path: string }
    const base64 = path.endsWith('scene.bin') ? PIXELS : path.endsWith('sprites.bin') ? PICTURES : undefined

    return { value: base64 === undefined ? '' : { base64 } } as never
  })
  on('tool.call', { tool: 'mcp__task-progress__progress' }, () => ({ result: 'ok' }))
  const { clock, seen } = await begin($, on, 'xterm-ghostty')
  await $.tool.call({ tool: 'mcp__task-progress__progress', tasks: ['a', 'b', 'c', 'd'].map((subject, i) => ({ subject, status: i === 0 ? 'completed' : 'pending' })) } as never)
  await clock.settle()
  const ui = await mountPane($)
  const images = async () => (await ui.findAll({ type: 'Image' })).map(i => ({ key: String(i.key), alt: String(i.props.alt) }))
  const atRest = await images()
  expect(atRest[0]?.alt).toBe('Citadel, 4 of 16 windows lit')
  await command($, 'day')
  await clock.advance(PLAY_MS / 2)
  const playingImages = await images()
  expect(playingImages[0]?.alt).toBe('Citadel, 8 of 16 windows lit')
  expect(playingImages.map(i => i.key)).toEqual(atRest.map(i => i.key))
  await clock.advance(PLAY_MS)
  expect((await images())[0]?.alt).toBe('Citadel, 4 of 16 windows lit')
  expect(seen.toasts).toEqual([])
  await ui.unmount()
})

test('the GIF is written by the tool and its path told', async ($, on) => {
  const { clock, seen } = await begin($, on)
  seen.answer = () => ({ stdout: '{"v":1,"path":"/home/me/a.gif"}', exitCode: 0 })
  await command($, 'gif')
  await clock.settle()
  expect(seen.runs[0]).toContain('gif')
  expect(seen.toasts.join()).toContain('/home/me/a.gif')
})

test('what is missing is said, and nothing plays', async ($, on) => {
  const { clock, seen } = await begin($, on)
  seen.answer = () => ({ stdout: '', exitCode: 3 })
  await command($, 'gif')
  await clock.settle()
  expect(seen.toasts.join()).toContain('Pillow')
  seen.answer = () => {
    throw new Error('spawn python3 ENOENT')
  }
  await command($, 'day')
  await clock.settle()
  expect(seen.toasts.join()).toContain('python3')
  const ui = await mountPane($)
  expect(await ui.find({ type: 'Text', text: /lệnh ·/ })).toBeUndefined()
  await ui.unmount()
})

test('a command that names nothing known says how to use it', async ($, on) => {
  await begin($, on)
  expect(JSON.stringify(await command($, 'year'))).toContain('day|month|gif')
})

test('the buttons stand where the list is empty, and not beside a list', async ($, on) => {
  await begin($, on)
  const ui = await mountPane($)
  expect(await ui.find({ type: 'Text', text: /^Xuất GIF$/ })).toBeDefined()
  await $.tool.call({ tool: 'mcp__task-progress__progress', tasks: [{ subject: 'only', status: 'pending' }] } as never)
  expect(await ui.find({ type: 'Text', text: /^Xuất GIF$/ })).toBeUndefined()
  await ui.unmount()
})

type Held = (ran: { stdout: string; exitCode: number }) => void
function holdRuns(seen: Seen): Held[] {
  const held: Held[] = []
  seen.answer = () => new Promise<{ stdout: string; exitCode: number }>(resolve => held.push(resolve))

  return held
}

test('a load that ends after another range was asked for plays nothing', async ($, on) => {
  const { clock, seen } = await begin($, on)
  const held = holdRuns(seen)
  await command($, 'day')
  await clock.settle()
  await command($, 'month')
  await clock.settle()
  held[0]?.({ stdout: TIMELINE, exitCode: 0 })
  await clock.settle()
  const ui = await mountPane($)
  expect(await ui.find({ type: 'Text', text: /Đang đọc nhật ký/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^■ Tháng này$/ })).toBeDefined()
  await ui.unmount()
})

test('a load stopped by a second press plays nothing when it ends', async ($, on) => {
  const { clock, seen } = await begin($, on)
  const held = holdRuns(seen)
  await command($, 'day')
  await clock.settle()
  await command($, 'day')
  held[0]?.({ stdout: TIMELINE, exitCode: 0 })
  await clock.settle()
  const ui = await mountPane($)
  expect(await ui.find({ type: 'Text', text: /lệnh ·|Đang đọc/ })).toBeUndefined()
  await ui.unmount()
})

test('a replay can be stopped in a low pane too', async ($, on) => {
  const { clock } = await begin($, on)
  await command($, 'day')
  await clock.settle()
  const missing: number[] = []
  for (let rows = 16; rows <= 44; rows += 4) {
    const ui = await mountPane($, rows)
    if ((await ui.find({ type: 'Text', text: /■ Hôm nay/ })) === undefined) missing.push(rows)
    await ui.unmount()
  }
  expect(missing).toEqual([])
})

test('a load that a reload cut off is over', async ($, on) => {
  let kept: unknown = { state: 'loading', range: 'day', steps: [], startedAt: NOW - 1000 }
  on('state.get', { plugin: 'task-progress', key: 'chronicle' }, () => ({ value: { value: kept, version: 1 } }) as never)
  on('state.set', { plugin: 'task-progress', key: 'chronicle' }, (_$, e) => {
    kept = (e as { value: unknown }).value

    return { value: { value: kept, version: 2, isWritten: true } } as never
  })
  await begin($, on)
  expect((kept as { state: string }).state).toBe('idle')
})
