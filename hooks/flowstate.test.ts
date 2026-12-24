import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const NOW = 1_700_000_000_000
const DAY = 86_400_000
const BOARD_MS = 120_000
const OPTIONS = { flowCommand: '~/bin/board', watchCommand: '~/bin/watcher', watchPattern: 'mytool open' }

const task = (key: string, change: object = {}) => ({
  key, name: key, title: `Title of ${key}`, issue: '', step: 3, group: 'you', since: NOW - DAY, status: 'On test', isStuck: false,
  trail: [{ name: 'Check', state: 'now', text: 'not checked', when: '' }], notes: [], links: ['https://git.example/1', 'https://git.example/2'], prompt: `Next step of ${key}`, branches: [`dev-${key}`], ...change,
})
const boardText = (tasks: object[], change: object = {}) => JSON.stringify({ v: 1, at: NOW, problem: '', tasks, counts: { todo: 0, done: 0 }, news: { since: '', items: [] }, ...change })

type Seen = { runs: Array<{ argv: readonly string[]; stdin?: string }>; toasts: string[]; copied: string[]; box: string; board: string; exitCode: number; branch: string; entry: object; usage: object }

/** The engine beneath the mod: the board script, git, the prompt box, the clipboard and the session's own registry entry. */
function world(on: On): Seen {
  const seen: Seen = { runs: [], toasts: [], copied: [], box: '', board: boardText([task('a'), task('b')]), exitCode: 0, branch: 'dev-a', entry: { name: 'A topic', nameSource: 'auto' }, usage: {} }
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', (_$, e) => {
    seen.toasts.push(String((e as { text?: unknown }).text))

    return { value: undefined }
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
  on('classic.UserPromptSubmit', () => ({}) as never)
  on('env.get', (_$, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.id', () => ({ value: 'self' }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('command.register', () => ({ value: { isRegistered: true } }) as never)
  on('tool.register', () => ({ value: { isRegistered: true } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('session.usage', () => ({ value: seen.usage }) as never)
  on('fs.write', () => ({ value: undefined }) as never)
  on('fs.list', (_$, e) => ({ value: (e as { path: string }).path === '/home/me/.claude/sessions' ? [{ name: '1.json', kind: 'file', mtimeMs: NOW, size: 1 }] : [] }) as never)
  on('fs.read', () => ({ value: JSON.stringify({ sessionId: 'self', pid: 1, kind: 'interactive', status: 'busy', ...seen.entry }) }) as never)
  on('tool.call', { tool: 'Edit' }, () => ({ result: {} }) as never)
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: 'opened', stderr: '' } }) as never)
  on('process.run', (_$, e) => {
    seen.runs.push({ argv: e.argv, stdin: e.init?.stdin })
    const line = e.argv.join(' ')
    const stdout = line.startsWith('/home/me/bin/board') ? seen.board : line.startsWith('/home/me/bin/watcher') ? JSON.stringify([{ key: 'thread x', label: 'Thread', args: ['--thread', 'x'] }]) : line.includes('rev-parse') ? '/work/api\n' : `## ${seen.branch}\n`

    return { value: { stdout, stderr: 'no broker', exitCode: line.startsWith('/home/me/bin/board') ? seen.exitCode : 0, isStdoutTruncated: false, isStderrTruncated: false } }
  })

  return seen
}

const boardRuns = (seen: Seen) => seen.runs.filter(r => r.argv[0] === '/home/me/bin/board')
const mountPane = ($: Engine, bodyRows = 50) =>
  $.ui.mount({ plugin: 'task-progress', surface: 'terminal', component: 'Pane', props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns: 60, scroll: { bodyRows } } as never, requestId: 'task-progress' })
type Pane = Awaited<ReturnType<typeof mountPane>>
const has = async (ui: Pane, text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined
async function begin($: Engine, on: On) {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  await $.session.start({ cwd: '/work', source: 'startup' } as never)
  await clock.settle()
  const ui = await mountPane($)
  const press = async (key: string) => {
    await ui.press({ key })
    await clock.settle()
    await ui.redraw()
  }

  return { clock, seen, ui, press }
}

test('without a board script there is no board tab and nothing runs', { options: {} }, async ($, on) => {
  const { seen, ui } = await begin($, on)
  expect(boardRuns(seen)).toHaveLength(0)
  expect(await has(ui, /^Luồng$/)).toBe(false)
  expect(await has(ui, /^Chưa có việc nào\.$/)).toBe(true)
})

test('the board is read at the start and again while the session is open', { options: OPTIONS }, async ($, on) => {
  const { clock, seen, ui, press } = await begin($, on)
  expect(boardRuns(seen).map(r => r.argv.slice(1))).toEqual([['--cached'], []])
  await clock.advance(BOARD_MS)
  await clock.settle()
  expect(boardRuns(seen)).toHaveLength(3)
  await press('tab-flow')
  expect(await has(ui, /Title of a/)).toBe(true)
  expect(await has(ui, /2 việc, cập nhật/)).toBe(true)
})

test('a script that fails keeps the last board and says so', { options: OPTIONS }, async ($, on) => {
  const { clock, seen, ui, press } = await begin($, on)
  await press('tab-flow')
  seen.exitCode = 1
  await clock.advance(BOARD_MS)
  await clock.settle()
  await ui.redraw()
  expect(await has(ui, /Title of a/)).toBe(true)
  expect(await has(ui, /no broker/)).toBe(true)
})

test('a press on a task opens it and a second press closes it', { options: OPTIONS }, async ($, on) => {
  const { ui, press } = await begin($, on)
  await press('tab-flow')
  await press('task-a')
  // the hidden card of the task has its steps too, without the indent
  expect(await has(ui, /^ {2}● Check/)).toBe(true)
  await press('task-a')
  expect(await has(ui, /^ {2}● Check/)).toBe(false)
})

test('the tabs keep their row whichever view is open and whoever waits', { options: OPTIONS }, async ($, on) => {
  const { ui, press } = await begin($, on)
  const above = async () => (await ui.findAll({ type: 'Text' })).findIndex(t => t.text === 'Luồng')
  const first = await above()
  await press('tab-flow')
  expect(await above()).toBe(first)
  await press('task-a')
  expect(await above()).toBe(first)
})

test('the advice names the task that waits for the user, and a press opens it on the board', { options: OPTIONS }, async ($, on) => {
  const { ui, press } = await begin($, on)
  expect(await has(ui, /^Nên làm tiếp ─+ 1 ngày$/)).toBe(true)
  await press('next')
  expect(await has(ui, /● Check/)).toBe(true)
  // a second press shows it again and does not fold it
  await press('next')
  expect(await has(ui, /● Check/)).toBe(true)
})

test('the board is the one part of the pane that scrolls', { options: OPTIONS }, async ($, on) => {
  const { ui, press } = await begin($, on)
  await press('tab-flow')
  const scrollers = (await ui.findAll({ type: 'Box' })).filter(b => (b.props as { overflowY?: string }).overflowY === 'scroll')
  expect(scrollers).toHaveLength(1)
})

test('the next step goes into the prompt box and is never sent; a draft of the user stays', { options: OPTIONS }, async ($, on) => {
  const { seen, press } = await begin($, on)
  await press('tab-flow')
  await press('task-a')
  await press('fill-a')
  expect(seen.box).toBe('Next step of a')
  // what the last press left there may be replaced
  await press('task-b')
  await press('fill-b')
  expect(seen.box).toBe('Next step of b')
  seen.box = 'my own words'
  await press('fill-b')
  expect(seen.box).toBe('my own words')
  expect(seen.toasts.join()).toContain('Khung prompt đang có chữ')
})

test('the links are copied and a task is marked done through the script', { options: OPTIONS }, async ($, on) => {
  const { seen, ui, press } = await begin($, on)
  await press('tab-flow')
  await press('task-a')
  await press('copy-a')
  expect(seen.copied).toEqual(['https://git.example/1\nhttps://git.example/2'])
  seen.board = boardText([task('a', { group: 'done' }), task('b')])
  await press('done-a')
  expect(boardRuns(seen).at(-1)?.argv).toEqual(['/home/me/bin/board', '--done', 'a'])
  expect(await has(ui, /^Vừa xong /)).toBe(true)
  await press('undo-a')
  expect(boardRuns(seen).at(-1)?.argv).toEqual(['/home/me/bin/board', '--undo', 'a'])
})

test('a session without tasks opens with the news and the stuck tasks, which give way to its first task', { options: OPTIONS }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  seen.board = boardText([task('a', { isStuck: true })], { news: { since: 'since 17:00', items: [{ title: 'B', text: 'merged', when: '09:00' }] } })
  await $.session.start({ cwd: '/work', source: 'startup' } as never)
  await clock.settle()
  const ui = await mountPane($)
  expect(await has(ui, /^Tin mới /)).toBe(true)
  expect(await has(ui, /^Đang kẹt /)).toBe(true)
  expect(await has(ui, /since 17:00/)).toBe(true)
  await ui.press({ key: 'task-a' })
  await clock.settle()
  await ui.redraw()
  expect(await has(ui, /● Check/)).toBe(true)
  await ui.press({ key: 'tab-todo' })
  await $.tool.call({ tool: 'mcp__task-progress__progress', tasks: [{ subject: 'One', status: 'pending' }] } as never)
  await ui.redraw()
  expect(await has(ui, /^Tin mới /)).toBe(false)
  expect(await has(ui, /One/)).toBe(true)
})

test('a session is named after the task whose branch it edits, once, and never over a name of the user', { options: OPTIONS }, async ($, on) => {
  const { clock, seen } = await begin($, on)
  const ask = async () => ((await $.classic.UserPromptSubmit({ prompt: 'go' } as never)) as { sessionTitle?: string } | undefined)?.sessionTitle
  expect(await ask()).toBeUndefined()
  await $.tool.call({ tool: 'Edit', file_path: '/work/api/x.ts', old_string: 'a', new_string: 'b' } as never)
  await clock.settle()
  expect(await ask()).toBe('a')
  seen.entry = { name: 'a', nameSource: 'user' }
  expect(await ask()).toBeUndefined()
  seen.entry = { name: 'My name', nameSource: 'user' }
  expect(await ask()).toBeUndefined()
})

test('a thread that goes under watch is handed to the board', { options: OPTIONS }, async ($, on) => {
  const { clock, seen } = await begin($, on)
  await $.tool.call({ tool: 'Bash', command: 'mytool open' } as never)
  await clock.settle()
  const handed = boardRuns(seen).find(r => r.argv[1] === '--watch')
  expect(JSON.parse(handed?.stdin ?? '[]')).toEqual([{ key: 'thread x', label: 'Thread', args: ['--thread', 'x'] }])
})

test('a short opening screen has the quota under it', { options: OPTIONS }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  seen.board = boardText([task('a')], { news: { since: '', items: [{ title: 'B', text: 'merged', when: '17:24' }] } })
  seen.usage = { context: { percent: 17 } }
  await $.session.start({ cwd: '/work', source: 'startup' } as never)
  await clock.settle()
  // the usage is read every 5 seconds
  await clock.advance(5000)
  const ui = await mountPane($, 36)
  expect(await has(ui, /^Tin mới /)).toBe(true)
  expect(await has(ui, /^Hạn mức /)).toBe(true)
  expect(await has(ui, /^Context +17%$/)).toBe(true)
  await ui.unmount()
})
