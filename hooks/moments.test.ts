import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { TaskStatus } from '../types'
import { SCENE_H, SCENE_W, decode, encode } from './canvas'
import { FALLS_MS as DRAGON_FALLS_MS } from './champion'
import { FIRE_CUTS, FIREWORK_SIZE, HOUSE_CUTS, WINDOW_CUTS } from './cuts'
import { FALLS_MS } from './foe'
import { AWAKEN_MS, FELLED_MS, RAY_MS } from './show'

const NOW = 1_700_000_000_000
/** A little more than one check of the painting: a show that is due has begun. */
const SOON = 1100
const PIXELS = encode(new Uint8Array(768 + SCENE_W * SCENE_H))
const PICTURES = encode(new Uint8Array([...HOUSE_CUTS, ...FIRE_CUTS, ...WINDOW_CUTS].reduce((sum, c) => sum + c.width * c.height * 4, FIREWORK_SIZE ** 2)))
const PASSED = { result: { stdout: 'Tests:       3 passed, 3 total', stderr: '' } }
const FAILED = { isError: true, result: 'Error: Exit code 1', text: 'Exit code 1\nTests:       1 failed, 2 passed, 3 total' }

type World = { focus: string; usage: object; bash: object; blits: string[]; awaken: string }

function world(on: On): World {
  const seen: World = { focus: 'focused', usage: {}, bash: PASSED, blits: [], awaken: '' }
  for (const event of ['ui.status', 'ui.log', 'ui.toast'] as const) on(event, () => ({ value: undefined }))
  on('ui.message', () => ({}) as never)
  on('ui.blit', (_$, e) => {
    const { key, source } = e as unknown as { key: string; source: { rgba: string } }
    seen.blits.push(key)
    if (key === 'awaken') seen.awaken = source.rgba

    return { value: {} } as never
  })
  on('env.get', (_$, e) => ({ value: ({ HOME: '/home/me', TERM: 'xterm-ghostty' } as Record<string, string>)[e.name] }))
  on('state.get', { plugin: 'engine', key: 'cellPixels' }, () => ({ value: { value: { width: 10, height: 22 }, version: 1 } }) as never)
  on('state.get', { plugin: 'engine', key: 'focus' }, () => ({ value: { value: seen.focus, version: 1 } }) as never)
  on('session.id', () => ({ value: 'self' }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('command.register', () => ({ value: { isRegistered: true } }) as never)
  on('tool.register', () => ({ value: { isRegistered: true } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('session.usage', () => ({ value: seen.usage }) as never)
  on('fs.write', () => ({ value: undefined }) as never)
  on('fs.list', () => ({ value: [] }) as never)
  on('fs.read', (_$, e) => {
    const { path } = e as { path: string }

    return { value: path.endsWith('scene.bin') ? { base64: PIXELS } : path.endsWith('sprites.bin') ? { base64: PICTURES } : '' } as never
  })
  on('process.run', () => ({ value: { stdout: '', stderr: '', exitCode: 1, isStdoutTruncated: false, isStderrTruncated: false } }))
  on('tool.call', { tool: 'Bash' }, () => seen.bash as never)

  return seen
}

/** `A:2/3` is a phase A of three tasks, two of them done; the first open task of the first open phase runs. */
function listOf(text: string) {
  let isTaken = false

  return text.split(' ').flatMap(part => {
    const [, parent = '', done = '0', total = '0'] = /^(\w*):(\d+)\/(\d+)$/.exec(part) ?? []

    return Array.from({ length: Number(total) }, (_, i) => {
      const isRunning = i >= Number(done) && !isTaken
      isTaken ||= isRunning
      const status: TaskStatus = i < Number(done) ? 'completed' : isRunning ? 'in_progress' : 'pending'

      return { subject: `${parent}${i}`, status, ...(parent === '' ? {} : { parent }) }
    })
  })
}

async function begin($: Engine, on: On) {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  await $.session.start({ cwd: '/work', source: 'startup' } as never)
  await clock.settle()
  const ui = await $.ui.mount({ plugin: 'task-progress', surface: 'terminal', component: 'Pane', props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns: 58, scroll: { bodyRows: 50 } } as never, requestId: 'task-progress' })
  await clock.settle()
  const pictures = async () => (await ui.findAll({ type: 'Image' })).map(i => String(i.key)).filter(k => k !== 'citadel')
  const list = async (text: string) => {
    await $.tool.call({ tool: 'mcp__task-progress__progress', tasks: listOf(text) } as never)
    await clock.settle()
  }
  const run = async (command: string, answer: object) => {
    seen.bash = answer
    await $.tool.call({ tool: 'Bash', command } as never)
    await clock.settle()
  }
  const has = async (text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined

  return { clock, seen, ui, pictures, list, run, has }
}

test('a task that is done sends one ray, which ends; the list as first seen sends none', async ($, on) => {
  const { clock, seen, ui, pictures, list } = await begin($, on)
  await list(':1/4')
  await clock.advance(SOON)
  expect(await pictures()).toEqual([])
  await list(':2/4')
  await clock.advance(300)
  expect(await pictures()).toEqual(['ray'])
  await clock.advance(RAY_MS + SOON)
  expect(await pictures()).toEqual([])
  expect(seen.blits.includes('ray')).toBe(true)
  // the same list again is no news, and at rest nothing is painted
  await list(':2/4')
  const count = seen.blits.length
  await clock.advance(3000)
  expect(await pictures()).toEqual([])
  expect(seen.blits.length).toBe(count)
  await ui.unmount()
})

test('rays wait while nobody looks, and come as one', async ($, on) => {
  const { clock, seen, ui, pictures, list } = await begin($, on)
  await list(':0/6')
  seen.focus = 'blurred'
  await list(':1/6')
  await list(':3/6')
  await clock.advance(20_000)
  expect(await pictures()).toEqual([])
  seen.focus = 'focused'
  await clock.advance(SOON)
  expect(await pictures()).toEqual(['ray'])
  await clock.advance(RAY_MS + SOON)
  expect(await pictures()).toEqual([])
  await ui.unmount()
})

test('the last task wakes the tree over the whole painting, alone, and all is as before after it', async ($, on) => {
  const { clock, seen, ui, pictures, list } = await begin($, on)
  await list('A:1/2 B:0/2')
  await clock.advance(SOON)
  await list('A:2/2 B:2/2')
  await clock.advance(SOON)
  expect(await pictures()).toEqual(['awaken'])
  await clock.advance(AWAKEN_MS + 2 * SOON)
  expect(await pictures()).toEqual([])
  expect(seen.blits.includes('ray') || seen.blits.includes('felled')).toBe(false)
  await ui.unmount()
})

test('the last foe has no health left in the awakening', async ($, on) => {
  const { clock, seen, ui, list } = await begin($, on)
  await list('A:2/2 B:1/2')
  await clock.advance(SOON)
  await list('A:2/2 B:2/2')
  // the dragon of the last phase falls first
  await clock.advance(SOON)
  expect(seen.awaken).toBe('')
  await clock.advance(DRAGON_FALLS_MS + SOON)
  const pixels = decode(seen.awaken)
  const isRed = (i: number) => (pixels[i] ?? 0) > 100 && (pixels[i + 1] ?? 0) < 60
  expect(pixels.length > 0).toBe(true)
  expect(Array.from({ length: pixels.length / 4 }, (_, i) => i * 4).filter(isRed).length).toBe(0)
  await ui.unmount()
})

test('a beaten phase gets its title after the ray, and the next foe comes', async ($, on) => {
  const { clock, ui, pictures, list, has } = await begin($, on)
  await list('Base:1/2 Hook:0/3')
  expect(await has(/^Base$/)).toBe(true)
  expect(await has(/^còn 1 \/ 2$/)).toBe(true)
  expect(await pictures()).toEqual(['foe'])
  await list('Base:2/2 Hook:0/3')
  expect(await has(/^đã gục$/)).toBe(true)
  await clock.advance(RAY_MS + 400)
  expect(await pictures()).toEqual(['foe', 'felled'])
  await clock.advance(FELLED_MS + FALLS_MS)
  expect(await pictures()).toEqual(['foe'])
  expect(await has(/^Hook$/)).toBe(true)
  expect(await has(/^còn 3 \/ 3$/)).toBe(true)
  await ui.unmount()
})

test('shows found by calls that overlap all play, one after the other', async ($, on) => {
  const { clock, seen, ui, pictures } = await begin($, on)
  const say = (text: string) => $.tool.call({ tool: 'mcp__task-progress__progress', tasks: listOf(text) } as never)
  await say('Base:1/2 Hook:0/3')
  await clock.settle()
  // both wait for the eyes, then three calls look for them at once
  seen.focus = 'blurred'
  await say('Base:2/2 Hook:0/3')
  await clock.settle()
  seen.focus = 'focused'
  await Promise.all([say('Base:2/2 Hook:0/3'), say('Base:2/2 Hook:0/3'), say('Base:2/2 Hook:0/3')])
  // what is on the screen is asked, not what was sent: a picture that stays the same is not sent again
  const played = new Set<string>()
  for (let ms = 0; ms < RAY_MS + FELLED_MS + 2 * SOON; ms += 400) {
    await clock.advance(400)
    for (const key of await pictures()) played.add(key)
  }
  expect([played.has('ray'), played.has('felled')]).toEqual([true, true])
  await clock.advance(SOON)
  expect((await pictures()).filter(k => k !== 'foe')).toEqual([])
  await ui.unmount()
})

test('an awakening nobody watched being made waits for the next look', async ($, on) => {
  const { clock, seen, ui, pictures } = await begin($, on)
  const say = (text: string) => $.tool.call({ tool: 'mcp__task-progress__progress', tasks: listOf(text) } as never)
  await say(':2/3')
  await clock.settle()
  const last = say(':3/3')
  // the eyes leave while the picture is made
  await clock.advance(8)
  seen.focus = 'blurred'
  await last
  await clock.advance(AWAKEN_MS)
  expect(await pictures()).toEqual([])
  seen.focus = 'focused'
  await clock.advance(SOON)
  expect(await pictures()).toEqual(['awaken'])
  await ui.unmount()
})

test('a failed test run brings a storm that rains out, and a passed one clears it', async ($, on) => {
  const { clock, seen, ui, pictures, run } = await begin($, on)
  await run('npx jest a.spec.ts', FAILED)
  expect(await pictures()).toEqual(['sky-0', 'sky-1'])
  await clock.advance(50_000)
  const count = seen.blits.length
  expect(count > 100).toBe(true)
  await clock.advance(5000)
  expect(seen.blits.length).toBe(count)
  expect(await pictures()).toEqual(['sky-0', 'sky-1'])
  await run('ls', { result: { stdout: '', stderr: '' } })
  await clock.advance(3000)
  expect((await pictures()).length).toBe(2)
  await run('npx jest a.spec.ts', PASSED)
  await clock.advance(4000)
  expect(await pictures()).toEqual([])
  await ui.unmount()
})

test('a failed test run reaches the model as it was', async ($, on) => {
  const { ui, seen } = await begin($, on)
  seen.bash = FAILED
  const ran = (await $.tool.call({ tool: 'Bash', command: 'npx jest' } as never)) as { isError?: boolean; text?: string }
  expect([ran.isError, ran.text]).toEqual([true, FAILED.text])
  await ui.unmount()
})

test('leaves fall while the session costs, and rest when it does not', async ($, on) => {
  const { clock, seen, ui, pictures } = await begin($, on)
  seen.usage = { cost: { usd: 1 } }
  await clock.advance(6000)
  expect(await pictures()).toEqual([])
  seen.usage = { cost: { usd: 1.5 } }
  await clock.advance(6000)
  expect(await pictures()).toEqual(['sky-0', 'sky-1'])
  await clock.advance(75_000)
  expect(await pictures()).toEqual([])
  const count = seen.blits.length
  await clock.advance(5000)
  expect(seen.blits.length).toBe(count)
  await ui.unmount()
})

test('with the motion option off the foe and the storm stand still and no show plays', { options: { isMotionOn: false } }, async ($, on) => {
  const { clock, seen, ui, pictures, list, run } = await begin($, on)
  await list('A:0/2 B:0/2')
  await list('A:1/2 B:0/2')
  await run('npm test', FAILED)
  await clock.advance(5000)
  expect(await pictures()).toEqual(['sky-0', 'sky-1', 'foe'])
  await list('A:2/2 B:2/2')
  await clock.advance(FALLS_MS + SOON)
  await run('npm test', PASSED)
  await clock.advance(5000)
  expect(await pictures()).toEqual([])
  expect(seen.blits).toEqual([])
  await ui.unmount()
})
