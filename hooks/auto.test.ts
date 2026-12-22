import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const NOW = 1_700_000_000_000
const FOLLOW_MS = 120_000
const MINE = { kind: 'composer' }

type Seen = { prompts: Array<{ text: string; context?: readonly string[] }>; kept: string[]; refusal: string; runs: Array<{ argv: readonly string[]; stdin?: string }>; toasts: string[]; reply: (argv: readonly string[]) => { exitCode: number; stdout: string }; verdict: 'allow' | 'deny' }

/** The engine beneath the mod: every prompt that enters, every process and every toast is kept. */
function world(on: On): Seen {
  const seen: Seen = { prompts: [], kept: [], refusal: '', runs: [], toasts: [], reply: () => ({ exitCode: 3, stdout: '' }), verdict: 'allow' }
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', (_$, e) => {
    seen.toasts.push(String((e as { text?: unknown }).text))

    return { value: undefined }
  })
  on('env.get', (_$, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.id', () => ({ value: 'self' }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('command.register', () => ({ value: { isRegistered: true } }) as never)
  on('tool.register', () => ({ value: { isRegistered: true } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('session.end', () => ({ sessionId: 'self' }) as never)
  on('prompt.submit', (_$, e) => {
    seen.prompts.push({ text: e.text, context: e.context })
    if (seen.refusal !== '') return { drop: seen.refusal }

    return { text: e.text }
  })
  on('tool.check', () => ({ decision: seen.verdict }))
  on('process.run', (_$, e) => {
    seen.runs.push({ argv: e.argv, stdin: e.init?.stdin })

    return { value: { stderr: '', isStdoutTruncated: false, isStderrTruncated: false, ...seen.reply(e.argv) } }
  })

  return seen
}

const mountPane = ($: Engine, bodyColumns = 98) =>
  $.ui.mount({ plugin: 'task-progress', surface: 'terminal', component: 'Pane', props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns, scroll: { bodyRows: 40 } } as never, requestId: 'task-progress' })
const press = async ($: Engine, key: string) => {
  const ui = await mountPane($)
  await ui.press({ key })
  await ui.unmount()
}
const say = ($: Engine, text: string, origin: object = MINE) => $.prompt.submit({ text, origin } as never)
const decide = async ($: Engine, command: string) => $.tool.check({ tool: 'Bash', input: { command } } as never) as Promise<{ decision: string; reason?: string }>

test('a session nobody raised adds nothing to a prompt and gates nothing', async ($, on) => {
  mock.clock(on, { now: NOW })
  const seen = world(on)
  await say($, 'hi')
  expect(seen.prompts[0]?.context).toBeUndefined()
  expect((await decide($, 'git push -f origin master')).decision).toBe('allow')
})

test('a press on a level lights it, tells Claude at once and goes beside every later prompt', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  const ui = await mountPane($)
  await ui.press({ key: 'level-push' })
  await clock.settle()
  await ui.redraw()
  expect((await ui.find({ type: 'Text', text: /^Tới push$/ }))?.props.bold).toBe(true)
  expect((await ui.find({ type: 'Text', text: /^Hỏi từng bước$/ }))?.props.bold).toBe(false)
  await ui.unmount()

  expect(seen.prompts).toHaveLength(1)
  expect(seen.prompts[0]?.text).toContain('"Tới push"')
  await say($, 'làm tiếp')
  expect(seen.prompts[1]?.context?.join()).toContain('"Tới push"')
})

test('the raised level asks before a push to master and a merge, and lets a feature branch through', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  world(on)
  await press($, 'level-push')
  await clock.settle()
  await say($, 'ok')
  expect((await decide($, 'git push -u origin feat/x')).decision).toBe('allow')
  expect((await decide($, 'gh pr merge 3')).decision).toBe('ask')
  const master = await decide($, 'git push origin master')
  expect(master.decision).toBe('ask')
  expect(master.reason).toContain('task-progress')
})

test('a denial of the engine stands', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  world(on).verdict = 'deny'
  await press($, 'level-mr')
  await clock.settle()
  expect((await decide($, 'git push origin master')).decision).toBe('deny')
})

test('a lower level starts no turn, holds at once and is told with the next prompt', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  await press($, 'level-mr')
  await clock.settle()
  await say($, 'làm đi')
  await press($, 'level-ask')
  await clock.settle()
  expect(seen.prompts).toHaveLength(2)
  expect((await decide($, 'git commit -m a')).decision).toBe('ask')
  await say($, 'commit đi')
  expect(seen.prompts[2]?.context?.join()).toContain('void')
  expect((await decide($, 'git commit -m a')).decision).toBe('allow')
})

test('a new conversation starts at the asking level and says so', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  await press($, 'level-mr')
  await clock.settle()
  await $.session.end({ sessionId: 'self', reason: 'clear' } as never)
  await say($, 'hi')
  expect(seen.prompts.at(-1)?.context?.join()).toContain('"Hỏi từng bước"')
  expect((await decide($, 'gh pr merge 3')).decision).toBe('allow')
})

test('a resumed conversation that was raised once is told that the old level is void', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  on('state.set', (_$, e, next) => {
    const { key, lasts } = e as unknown as { key: string; lasts?: string }
    if (lasts === 'transcript') seen.kept.push(key)

    return next(e)
  })
  await press($, 'level-push')
  await clock.settle()
  // the engine brings back what is kept with the transcript, and nothing else
  expect(seen.kept).toEqual(['wasRaised'])
  await $.session.end({ sessionId: 'self', reason: 'resume' } as never)
  await say($, 'tiếp tục')
  expect(seen.prompts.at(-1)?.context?.join()).toContain('void')
  expect((await decide($, 'git push -u origin feat/x')).decision).toBe('allow')
})

test('an option that is no pattern keeps the level where it is', { options: { askPattern: '(' } }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  await press($, 'level-push')
  await clock.settle()
  expect(seen.prompts).toHaveLength(0)
  expect(seen.toasts.join()).toContain('askPattern')
})

const FOLLOWS = { options: { watchPattern: 'forge open', watchCommand: '~/bin/watcher' } }
const FOUND = JSON.stringify([{ key: 'mr 4', label: 'MR !4 r', args: ['--mr', 'g/r:4'] }])
const isDetect = (argv: readonly string[]): boolean => argv.includes('--detect')
const openMr = ($: Engine, command = 'forge open') => $.tool.call({ tool: 'Bash', command } as never) as Promise<{ context?: readonly string[] }>
const bash = (on: On) => on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: 'opened', stderr: '', interrupted: false } }) as never)
const boot = ($: Engine) => $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })

test('a merge request a command opened is watched, and its merge wakes the session once', FOLLOWS, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  bash(on)
  let isMerged = false
  seen.reply = argv => (isDetect(argv) ? { exitCode: 0, stdout: FOUND } : argv.includes('--once') && isMerged ? { exitCode: 0, stdout: '{"event":"mr_merged","target":"test"}\n' } : { exitCode: 3, stdout: '' })
  await boot($)

  const ran = await openMr($)
  expect(ran.context?.join()).toContain('MR !4 r')
  const detect = seen.runs.find(r => isDetect(r.argv))
  expect(detect?.argv[0]).toBe('/home/me/bin/watcher')
  expect(JSON.parse(detect?.stdin ?? '{}')).toEqual({ command: 'forge open', output: 'opened' })
  const ui = await mountPane($)
  expect(await ui.find({ type: 'Text', text: /Đang theo dõi/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^MR !4 r/ })).toBeDefined()

  await clock.advance(FOLLOW_MS)
  await clock.settle()
  expect(seen.prompts).toHaveLength(0)
  isMerged = true
  await clock.advance(FOLLOW_MS)
  await clock.settle()
  expect(seen.prompts).toHaveLength(1)
  expect(seen.prompts[0]?.text).toContain('MR !4 r: merged into test')
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: /Đang theo dõi/ })).toBeUndefined()
  await ui.unmount()
  await clock.advance(FOLLOW_MS)
  await clock.settle()
  expect(seen.prompts).toHaveLength(1)
})

test('news the session did not take is kept and told at the next look', FOLLOWS, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  bash(on)
  seen.reply = argv => ({ exitCode: 0, stdout: isDetect(argv) ? FOUND : '{"event":"mr_merged","target":"test"}\n' })
  await boot($)
  await openMr($)
  seen.refusal = 'stopped'
  await clock.advance(FOLLOW_MS)
  await clock.settle()
  expect(seen.prompts).toHaveLength(1)
  expect(seen.toasts.join()).toContain('MR !4 r')
  seen.refusal = ''
  await clock.advance(FOLLOW_MS)
  await clock.settle()
  expect(seen.prompts).toHaveLength(2)
  await clock.advance(FOLLOW_MS)
  await clock.settle()
  expect(seen.prompts).toHaveLength(2)
})

test('another command starts no script, and a failing script never reaches the call', FOLLOWS, async ($, on) => {
  mock.clock(on, { now: NOW })
  const seen = world(on)
  bash(on)
  expect((await openMr($, 'ls')).context).toBeUndefined()
  expect(seen.runs.filter(r => isDetect(r.argv))).toHaveLength(0)
  seen.reply = () => {
    throw new Error('no such file')
  }
  expect((await openMr($)).context).toBeUndefined()
})

test('a watcher that keeps failing stops and says so in the pane', FOLLOWS, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  bash(on)
  seen.reply = argv => (isDetect(argv) ? { exitCode: 0, stdout: FOUND } : { exitCode: 1, stdout: '{"event":"error","detail":"auth failed"}\n' })
  await boot($)
  await openMr($)
  for (let i = 0; i < 5; i += 1) {
    await clock.advance(FOLLOW_MS)
    await clock.settle()
  }
  const ui = await mountPane($)
  expect(await ui.find({ type: 'Text', text: /MR !4 r {2}dừng: auth failed/ })).toBeDefined()
  await ui.unmount()
  expect(seen.prompts).toHaveLength(0)
  expect(seen.toasts.join()).toContain('auth failed')
})

test('without the options nothing is looked for', async ($, on) => {
  mock.clock(on, { now: NOW })
  const seen = world(on)
  bash(on)
  await openMr($)
  expect(seen.runs.filter(r => isDetect(r.argv))).toHaveLength(0)
})

test('a narrow pane keeps all three levels in short form', async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on)
  const ui = await mountPane($, 26)
  for (const label of ['Hỏi', 'Push', 'MR']) expect(await ui.find({ type: 'Text', text: new RegExp(`^${label}$`) })).toBeDefined()
  await ui.unmount()
})
