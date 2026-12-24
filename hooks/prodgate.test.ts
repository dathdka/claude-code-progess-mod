import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { configureProd, prodVerdict } from './prodgate'

const NOW = 1_700_000_000_000
const HOLD_MS = 60_000
const WRITE = 'PGPASSWORD=hunter2 psql -h db.example.com -c "delete from t"'
const READ = 'curl -s http://db.example.com/health'
const OPTIONS = { options: { prodPattern: 'db\\.example\\.com' } }

type Seen = { verdict: 'allow' | 'deny'; logs: string[]; ran: 'ok' | 'throw' | 'deny' | 'wait'; release: Array<() => void>; answer: 'allow' | 'deny' }

function world(on: On): Seen {
  const seen: Seen = { verdict: 'allow', logs: [], ran: 'ok', release: [], answer: 'allow' }
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', (_$, e) => {
    seen.logs.push(String((e as { text?: unknown }).text))

    return { value: undefined }
  })
  on('env.get', (_$, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.id', () => ({ value: 'self' }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('command.register', () => ({ value: { isRegistered: true } }) as never)
  on('tool.register', () => ({ value: { isRegistered: true } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('tool.check', () => ({ decision: seen.verdict }))
  on('classic.PermissionRequest', () => ({ decision: { behavior: seen.answer, message: 'no' } }) as never)
  on('tool.call', { tool: 'Bash' }, async () => {
    if (seen.ran === 'throw') throw new Error('boom')
    if (seen.ran === 'deny') return { deny: 'no' }
    if (seen.ran === 'wait') await new Promise<void>(done => seen.release.push(done))

    return { result: { stdout: '', stderr: '' } } as never
  })

  return seen
}

const mountPane = ($: Engine) =>
  $.ui.mount({ plugin: 'task-progress', surface: 'terminal', component: 'Pane', props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns: 60, scroll: { bodyRows: 12 } } as never, requestId: 'task-progress' })

async function rowText($: Engine): Promise<string> {
  const ui = await mountPane($)
  const found = await ui.find({ type: 'Text', text: /PROD|prodPattern/ })
  await ui.unmount()

  return found === undefined || found === null ? '' : JSON.stringify(found)
}

const decide = async ($: Engine, command: string) => $.tool.check({ tool: 'Bash', input: { command } } as never) as Promise<{ decision: string; reason?: string }>
const run = ($: Engine, command: string, extra: object = {}) => $.tool.call({ tool: 'Bash', command, ...extra } as never)

test('a production write asks at the asking level, with a reason that holds no secret', OPTIONS, async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on)
  const said = await decide($, WRITE)
  expect(said.decision).toBe('ask')
  expect(said.reason).toContain('PROD')
  expect(said.reason).toContain('psql DELETE')
  expect(said.reason).not.toContain('hunter2')
  expect((await decide($, READ)).decision).toBe('allow')
  expect((await decide($, 'ls')).decision).toBe('allow')
})

test('a refusal of the engine stays a refusal', OPTIONS, async ($, on) => {
  mock.clock(on, { now: NOW })
  const seen = world(on)
  seen.verdict = 'deny'
  expect((await decide($, WRITE)).decision).toBe('deny')
})

test('without a pattern nothing is gated and no row stands', async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on)
  expect((await decide($, WRITE)).decision).toBe('allow')
  await run($, WRITE)
  expect(await rowText($)).toBe('')
})

test('a pattern that cannot be read is told once and shown, and gates nothing', { options: { prodPattern: '(' } }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  await $.session.start({ cwd: '/w' } as never)
  await clock.settle()
  expect(seen.logs.filter(l => l.includes('prodPattern'))).toHaveLength(1)
  expect(await rowText($)).toContain('prodPattern')
  expect((await decide($, WRITE)).decision).toBe('allow')
})

test('the row stands while a production command runs and for a minute after, with no painting', OPTIONS, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  seen.ran = 'wait'
  const running = run($, WRITE, { agentId: 'sub-1' })
  await clock.settle()
  const shown = await rowText($)
  expect(shown).toContain('PROD')
  expect(shown).toContain('psql DELETE')
  expect(shown).not.toContain('hunter2')
  expect(shown).not.toContain('db.example.com')
  await clock.advance(HOLD_MS * 2)
  expect(await rowText($)).toContain('PROD')
  seen.release.forEach(done => done())
  await running
  await clock.advance(HOLD_MS - 1)
  expect(await rowText($)).toContain('PROD')
  await clock.advance(2)
  expect(await rowText($)).toBe('')
})

test('a command the engine refuses leaves no row', OPTIONS, async ($, on) => {
  mock.clock(on, { now: NOW })
  const seen = world(on)
  seen.verdict = 'deny'
  await run($, WRITE)
  expect(await rowText($)).toBe('')
})

test('a call that throws, or whose result is withheld after it ran, still holds the row', OPTIONS, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  seen.ran = 'throw'
  await run($, WRITE).catch(() => undefined)
  expect(await rowText($)).toContain('PROD')
  await clock.advance(HOLD_MS + 1)
  seen.ran = 'deny'
  await run($, WRITE)
  expect(await rowText($)).toContain('PROD')
})

test('a command the user refuses in the dialog leaves no row', OPTIONS, async ($, on) => {
  mock.clock(on, { now: NOW })
  const seen = world(on)
  seen.answer = 'deny'
  await run($, WRITE)
  expect(await rowText($)).toBe('')
})

test('one of two runs ending leaves the other one shown', OPTIONS, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  seen.ran = 'wait'
  const write = run($, WRITE)
  await clock.settle()
  const look = run($, READ)
  await clock.settle()
  seen.release[1]?.()
  await look
  await clock.advance(HOLD_MS * 2)
  expect(await rowText($)).toContain('psql DELETE')
  seen.release[0]?.()
  await write
})

test('a turn of the night shift is refused, since nobody is there to answer a dialog', async () => {
  configureProd(OPTIONS.options)
  const night = await prodVerdict({} as never, { command: WRITE }, true)
  expect(night?.decision).toBe('deny')
  expect(night?.reason).toContain('PROD ghi: psql DELETE')
  expect(await prodVerdict({} as never, { command: READ }, true)).toBeUndefined()
  configureProd({})
})

test('an unreadable pattern of this gate leaves the automation levels usable', { options: { prodPattern: '(' } }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  world(on)
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  const ui = await mountPane($)
  await ui.press({ key: 'level-push' })
  await clock.settle()
  await ui.redraw()
  expect((await ui.find({ type: 'Text', text: /^Tới push$/ }))?.props.bold).toBe(true)
  await ui.unmount()
})
