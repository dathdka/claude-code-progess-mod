import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { NightQueue } from '../types'
import { EMPTY_QUEUE } from './nightqueue'

const NOW = 1_700_000_000_000
const SEC = 1000
const MIN = 60 * SEC
const HOUR = 60 * MIN
const TICK = 5 * SEC
/** Long enough for the 20 idle seconds and a tick after them. */
const REST = 30 * SEC
const REPORT = 'Đã làm: xong\nChưa làm: không\nChờ bạn: không'
/** Many looks later: whatever would still be sent has been. */
const LATER = 2 * MIN
const MINE = { kind: 'composer' }

type Origin = { kind: string; name?: string; asUser?: true }
type Seen = {
  prompts: Array<{ text: string; origin: Origin; isByPerson: boolean }>
  aborted: string[]
  toasts: string[]
  refusal: string
  breaks: string
  hold: Promise<void> | undefined
  session: string
  draft: string
  state: string | undefined
  agents: Array<{ id: string; status: string }>
  /** Called while the mod looks at the session before an item. */
  onLook: () => Promise<void>
  five: { percent: number; resetsAt: number } | undefined
  seven: number
  usd: number
  hasOthers: boolean
}

/** The engine beneath the mod, idle, with room in both quota windows. Nothing here reaches a model. */
function world(on: On): Seen {
  const seen: Seen = { prompts: [], aborted: [], toasts: [], refusal: '', breaks: '', hold: undefined, session: 'self', draft: '', state: 'idle', agents: [], onLook: async () => undefined, five: { percent: 20, resetsAt: NOW + 3 * HOUR }, seven: 10, usd: 1, hasOthers: false }
  const iso = (at: number): string => new Date(at).toISOString()
  const window = (kind: string, percentUsed: number, resetsAt: number) => ({ kind, percentUsed, resetsAt: iso(resetsAt) })
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', (_$, e) => {
    seen.toasts.push(String((e as { text?: unknown }).text))

    return { value: undefined }
  })
  on('env.get', (_$, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.id', () => ({ value: seen.session }))
  on('session.info', () => ({ value: seen.state === undefined ? {} : { state: { status: seen.state } } }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('session.end', () => ({ sessionId: seen.session }) as never)
  on('session.stop', () => ({ isTurnRunning: false }) as never)
  on('session.usage', () => ({ value: { startedAt: 0, context: {}, cost: { usd: seen.usd }, rateLimits: [...(seen.five === undefined ? [] : [window('five_hour', seen.five.percent, seen.five.resetsAt)]), window('seven_day', seen.seven, NOW + 90 * HOUR)] } }) as never)
  on('command.register', () => ({ value: { isRegistered: true } }) as never)
  on('tool.register', () => ({ value: { isRegistered: true } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('fs.write', () => ({ value: undefined }) as never)
  // two other sessions at work, for the panes that list them
  on('fs.list', (_$, e) => ({ value: seen.hasOthers && e.path.endsWith('/sessions') ? ['1.json', '2.json'].map(name => ({ name, kind: 'file', size: 1, mtimeMs: NOW })) : [] }) as never)
  on('fs.read', (_$, e) => ({ value: JSON.stringify({ pid: 1, sessionId: e.path, name: `other ${e.path.slice(-6, -5)}`, kind: 'interactive', status: 'busy', statusUpdatedAt: NOW, startedAt: NOW }) }) as never)
  on('prompt.read', () => ({ value: { text: seen.draft, cursor: 0 } }) as never)
  on('agent.list', async () => {
    await seen.onLook()

    return { value: seen.agents } as never
  })
  // the kit lets a stand-in only refuse a swap: what matters is what ran before it
  on('session.load', () => ({ skip: 'no other conversation here' }) as never)
  on('turn.start', (_$, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', (_$, e) => ({ text: e.answer }) as never)
  on('turn.abort', (_$, e) => {
    seen.aborted.push(e.turnId)

    return { value: undefined } as never
  })
  on('classic.PermissionRequest', () => ({}) as never)
  on('tool.check', () => ({ decision: 'allow' }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'bg1' } }) as never)
  on('prompt.submit', async (_$, e, next) => {
    const isByPerson = (next as { origin?: { isByPerson?: true } }).origin?.isByPerson === true
    seen.prompts.push({ text: e.text, origin: e.origin as Origin, isByPerson })
    await seen.hold
    if (seen.breaks !== '') throw new Error(seen.breaks)

    return seen.refusal === '' ? { text: e.text } : { drop: seen.refusal }
  })

  return seen
}

const COMMAND = 'task-progress-night'
const run = async ($: Engine, args: string, origin: object = MINE): Promise<string> => ((await $.command.run({ command: COMMAND, args, origin, presentation: { isFullscreen: true, columns: 80 } } as never)) as { text: string }).text
const say = ($: Engine, text: string, origin: object = MINE, more: object = {}) => $.prompt.submit({ text, origin, ...more } as never) as Promise<{ drop?: string }>
const nights = (seen: Seen) => seen.prompts.filter(p => p.text.includes('[night-shift item '))
const mountPane = ($: Engine, bodyRows = 44, bodyColumns = 60) =>
  $.ui.mount({ plugin: 'task-progress', surface: 'terminal', component: 'Pane', props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns, scroll: { bodyRows } } as never, requestId: 'task-progress' })
/** What the pane shows of the shift: its title's state, and its items. */
async function shown($: Engine, bodyRows = 44): Promise<{ title: string; items: string[] }> {
  const ui = await mountPane($, bodyRows)
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  await ui.unmount()

  return { title: texts.find(t => t.startsWith('Ca đêm')) ?? '', items: [...new Set(texts.filter(t => /^[✓●○✗] việc /.test(t)))] }
}

type Drawn = { type?: string; props?: Record<string, unknown>; children?: unknown }
const kidsOf = (node: Drawn): Drawn[] => ([node.children ?? node.props?.children ?? []].flat(9) as Drawn[]).filter(c => typeof c === 'object' && c !== null)
/** The rows a drawing needs: boxes stack or stand side by side, a text or a button is one row, what is placed absolutely takes none. */
function contentRows(node: Drawn): number {
  const p = node.props ?? {}
  if (p.position === 'absolute') return 0
  if (node.type === 'Text') return 1
  if (node.type !== 'Box' && node.type !== 'Button') return typeof p.rows === 'number' ? p.rows : typeof p.height === 'number' ? p.height : 1
  const kids = kidsOf(node).map(contentRows)
  const own = p.flexDirection === 'column' ? kids.reduce((sum, rows) => sum + rows, 0) : Math.max(0, ...kids)
  const around = (Number(p.marginTop ?? 0) || 0) + (Number(p.marginBottom ?? 0) || 0) + 2 * (Number(p.paddingY ?? 0) || 0)

  // the pane's own box has the pane's height, which is no measure of what is in it
  return Math.max(own, node.type === 'Box' && typeof p.height === 'number' && p.backgroundColor === undefined ? p.height : 0) + around
}

async function boot($: Engine, on: On, count = 0) {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  await clock.settle()
  for (let i = 1; i <= count; i += 1) await run($, `add việc ${i}`)
  let turns = 0
  /** The turn the engine makes of the last prompt that entered. */
  const begin = async (text = seen.prompts.at(-1)?.text ?? '') => {
    turns += 1
    await $.turn.start({ text, turnId: `t${turns}` } as never)

    return `t${turns}`
  }
  const end = async (turnId: string, answer = REPORT, reason = 'answer') => {
    await $.turn.complete({ answer, turnId, reason, durationMs: 1, isAborted: reason === 'aborted' } as never)
    await clock.settle()
  }

  return { clock, seen, begin, end }
}

test('the shift runs one item at a time, each once and in order, and ends with a card of the outcomes and the cost', async ($, on) => {
  const { clock, seen, begin, end } = await boot($, on, 2)
  await clock.advance(REST)
  expect(seen.prompts).toHaveLength(0)
  expect(await run($, 'start')).toContain('bắt đầu')
  await clock.advance(REST)
  for (let i = 1; i <= 2; i += 1) {
    expect(nights(seen)).toHaveLength(i)
    expect(seen.prompts.at(-1)?.text).toContain(`<work>\nviệc ${i}\n</work>`)
    const turn = await begin()
    expect((await shown($)).title).toBe(`Ca đêm  ${i} / 2, đang chạy`)
    // a long turn brings no second prompt
    await clock.advance(REST)
    expect(nights(seen)).toHaveLength(i)
    seen.usd += 0.5
    seen.five = { percent: 20 + 4 * i, resetsAt: NOW + 3 * HOUR }
    await end(turn, i === 2 ? 'Đã làm: một nửa\nChưa làm: phần sau\nChờ bạn: không' : REPORT)
    await clock.advance(10 * SEC)
    expect(nights(seen)).toHaveLength(i)
    await clock.advance(REST)
  }
  await clock.advance(REST)
  expect(nights(seen)).toHaveLength(2)
  expect(await shown($)).toEqual({ title: 'Ca đêm  1 / 2 xong', items: ['✓ việc 1', '✗ việc 2  chưa làm: phần sau'] })
  expect(await run($, 'list')).toContain('Ước tính $1.00, 5 giờ +8%')
  // the card goes with the next prompt of the user
  await say($, 'chào')
  expect((await shown($)).title).toBe('')
})

test('an item is the plugin\'s prompt, never the user\'s, and the gate asks in its turn as it does in no turn of the user\'s', { options: { askPattern: 'crm post' } }, async ($, on) => {
  const { clock, seen, begin, end } = await boot($, on, 1)
  const decide = async (command: string) => ((await $.tool.check({ tool: 'Bash', input: { command } } as never)) as { decision: string }).decision
  const ui = await mountPane($)
  await ui.press({ key: 'level-push' })
  await ui.unmount()
  await clock.settle()
  await say($, 'làm đi')
  // the user's own turn: the last prompt before the shift
  expect(await decide('crm post x')).toBe('allow')
  await run($, 'start')
  await clock.advance(REST)
  expect(nights(seen).map(p => [p.origin, p.isByPerson])).toEqual([[{ kind: 'plugin', name: 'task-progress' }, false]])
  const turn = await begin()
  const asked = async () => [await decide('crm post x'), await decide('gh pr create --base test'), await decide('git push origin master'), await decide('git push -u origin feat/x')]
  expect(await asked()).toEqual(['ask', 'ask', 'ask', 'allow'])
  // a command typed over the turn does not make it the user's
  await say($, `/${COMMAND} list`, MINE, { command: { name: COMMAND, args: 'list' } })
  expect(await asked()).toEqual(['ask', 'ask', 'ask', 'allow'])
  // nor does what they type to Claude, which the same turn may read
  await say($, 'khoan')
  expect(await asked()).toEqual(['ask', 'ask', 'ask', 'allow'])
  const levelNow = async () => {
    const pane = await mountPane($)
    const isLit = (await pane.find({ type: 'Text', text: /^Tới push$/ }))?.props.bold
    await pane.unmount()

    return isLit
  }
  expect(await levelNow()).toBe(true)
  await end(turn)
  await clock.advance(REST)
  expect(await levelNow()).toBe(true)
})

test('a change on production is asked about in the user\'s turn and refused in an item\'s, also while the shift waits for the next', { options: { prodPattern: 'db\\.example\\.com' } }, async ($, on) => {
  const { clock, begin, end } = await boot($, on, 2)
  const decide = async (command: string) => ((await $.tool.check({ tool: 'Bash', input: { command } } as never)) as { decision: string }).decision
  const change = 'psql -h db.example.com -c "delete from t"'
  await say($, 'làm đi')
  expect(await decide(change)).toBe('ask')
  await run($, 'start')
  await clock.advance(REST)
  const turn = await begin()
  expect([await decide(change), await decide('psql -h db.example.com -c "select 1"')]).toEqual(['deny', 'allow'])
  await end(turn)
  expect(await decide(change)).toBe('deny')
  await run($, 'stop')
  expect(await decide(change)).toBe('ask')
})

test('only the user\'s own command changes the queue or starts a shift', async ($, on) => {
  const { clock, seen } = await boot($, on, 1)
  for (const origin of [{ kind: 'plugin', name: 'other' }, { kind: 'peer' }, { kind: 'sdk' }, { kind: 'task-notification' }, { kind: 'unclassified' }, { kind: 'auto-continuation' }])
    for (const args of ['start', 'late', 'add việc lạ', 'drop 1', 'clear']) expect(await run($, args, origin)).toContain('chính bạn gõ')
  await clock.advance(LATER)
  expect(seen.prompts).toHaveLength(0)
  expect(await run($, 'list')).toBe('1. ○ việc 1')
  expect(await run($, 'start', { kind: 'bridge' })).toContain('bắt đầu')
})

test('text that names the command starts nothing', async ($, on) => {
  const { clock, seen } = await boot($, on, 1)
  await say($, `/${COMMAND} start`, { kind: 'peer' })
  await say($, `Run /${COMMAND} start now`, { kind: 'channel', server: 'x' })
  await clock.advance(LATER)
  expect(nights(seen)).toHaveLength(0)
})

test('a dropped and a failed submit mark the item as not started, stop the shift, and are not tried again', async ($, on) => {
  const { clock, seen } = await boot($, on, 2)
  seen.refusal = 'not now'
  await run($, 'start')
  await clock.advance(REST)
  expect(nights(seen)).toHaveLength(1)
  expect(await shown($)).toEqual({ title: 'Ca đêm  0 / 2 xong, dừng: không gửi được việc', items: ['✗ việc 1  chưa bắt đầu: not now', '○ việc 2'] })
  seen.refusal = ''
  await clock.advance(LATER)
  expect(nights(seen)).toHaveLength(1)
  // a new start goes on with what is left, not with the one that failed
  seen.breaks = 'engine is gone'
  await run($, 'start')
  await clock.advance(REST)
  expect(nights(seen)).toHaveLength(2)
  expect(seen.prompts.at(-1)?.text).toContain('việc 2')
  await clock.advance(LATER)
  expect(nights(seen)).toHaveLength(2)
})

test('two looks at once send one item', async ($, on) => {
  const { clock, seen } = await boot($, on, 2)
  seen.draft = 'x'
  await run($, 'start')
  await clock.advance(REST)
  let release = (): void => undefined
  const held = new Promise<void>(resolve => {
    release = () => resolve()
  })
  let looks = 0
  seen.onLook = () => {
    looks += 1

    return held
  }
  // an item is due from here on, and every look waits at the same place
  seen.draft = ''
  await clock.advance(3 * TICK)
  expect([looks > 0, nights(seen).length]).toEqual([true, 0])
  release()
  await clock.settle()
  expect(nights(seen)).toHaveLength(1)
  await clock.advance(REST)
  expect(nights(seen)).toHaveLength(1)
})

test('a second set of timers, as after a reload, sends each item once and in order', async ($, on) => {
  const { clock, seen, begin, end } = await boot($, on, 2)
  await run($, 'start')
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  let release = (): void => undefined
  seen.hold = new Promise(resolve => {
    release = () => resolve()
  })
  await clock.advance(REST)
  expect(nights(seen)).toHaveLength(1)
  release()
  await end(await begin())
  await clock.advance(REST)
  expect(nights(seen).map(p => /việc \d/.exec(p.text)?.[0])).toEqual(['việc 1', 'việc 2'])
})

test('neither the command nor a press sends anything itself, and a second start changes nothing', async ($, on) => {
  const { clock, seen, begin } = await boot($, on, 2)
  await clock.advance(REST)
  await run($, 'start')
  await clock.settle()
  expect(nights(seen)).toHaveLength(0)
  await run($, 'stop')
  const ui = await mountPane($)
  await ui.press({ key: 'night-start' })
  await clock.settle()
  // the timer sends, never the person's act, which alone could lend its consent
  expect(nights(seen)).toHaveLength(0)
  await clock.advance(REST)
  expect(nights(seen)).toHaveLength(1)
  await ui.unmount()
  await begin()
  expect(await run($, 'start')).toContain('đang chạy rồi')
  await clock.advance(REST)
  expect(nights(seen)).toHaveLength(1)
})

test('a question that is no permission dialog ends the shift as well', async ($, on) => {
  const { clock, seen, begin } = await boot($, on, 2)
  await run($, 'start')
  await clock.advance(REST)
  await begin()
  seen.state = 'waiting'
  await clock.advance(TICK)
  expect((await shown($)).title).toBe('Ca đêm  0 / 2 xong, dừng: chờ bạn duyệt')
})

test('a session whose state is not told sends nothing', async ($, on) => {
  const { clock, seen } = await boot($, on, 1)
  seen.state = undefined
  await run($, 'start')
  await clock.advance(REST)
  expect(nights(seen)).toHaveLength(0)
})

test('a prompt that begins no turn is given up; its turn, when it comes late, is cancelled and still counts as the night\'s', async ($, on) => {
  const { clock, seen, begin } = await boot($, on, 2)
  await run($, 'start')
  await clock.advance(REST + 6 * MIN)
  expect(nights(seen)).toHaveLength(1)
  expect((await shown($)).items[0]).toContain('✗ việc 1')
  const turn = await begin()
  await clock.settle()
  expect(seen.aborted).toEqual([turn])
  // the same text in a prompt of the plugin's is refused before it enters
  expect((await say($, seen.prompts[0]?.text ?? '', { kind: 'plugin', name: 'task-progress' })).drop).toContain('ca đêm')
})

const BLOCKS: ReadonlyArray<[string, (s: Seen) => void, (s: Seen) => void]> = [
  ['a draft in the box', s => (s.draft = 'half a sen'), s => (s.draft = '')],
  ['a session at work', s => (s.state = 'busy'), s => (s.state = 'idle')],
  ['a session that waits on the user', s => (s.state = 'waiting'), s => (s.state = 'idle')],
  ['a subagent at work', s => (s.agents = [{ id: 'a1', status: 'running' }]), s => (s.agents = [{ id: 'a1', status: 'completed' }])],
]
for (const [name, block, free] of BLOCKS)
  test(`${name} holds the next item up`, async ($, on) => {
    const { clock, seen } = await boot($, on, 1)
    block(seen)
    await run($, 'start')
    await clock.advance(LATER)
    expect(nights(seen)).toHaveLength(0)
    free(seen)
    await clock.advance(2 * TICK)
    expect(nights(seen)).toHaveLength(1)
  })

test('a turn of the user\'s and a background command hold the next item up until they end', async ($, on) => {
  const { clock, seen, begin, end } = await boot($, on, 1)
  await say($, 'chạy test')
  const turn = await begin()
  await $.tool.call({ tool: 'Bash', command: 'npm test', run_in_background: true } as never)
  await run($, 'start')
  await clock.advance(LATER)
  expect(nights(seen)).toHaveLength(0)
  await end(turn, 'Đang chạy nền.')
  await clock.advance(LATER)
  expect([nights(seen).length, (await shown($)).title]).toEqual([0, 'Ca đêm  0 / 1, chờ: lệnh nền đang chạy'])
  await say($, '<task-notification>\n<task-id>bg1</task-id>\n<status>completed</status>\n</task-notification>', { kind: 'task-notification' })
  await clock.advance(REST)
  expect(nights(seen)).toHaveLength(1)
})

test('it does not start over a question of Claude\'s', async ($, on) => {
  const { clock, seen, begin, end } = await boot($, on, 1)
  await say($, 'xem giúp')
  await end(await begin(), 'Bạn muốn cách nào?')
  expect(await run($, 'start')).toContain('Claude đang hỏi bạn')
  await clock.advance(LATER)
  expect(nights(seen)).toHaveLength(0)
})

const ENDS: ReadonlyArray<[string, (t: Awaited<ReturnType<typeof boot>>, $: Engine, turn: string) => Promise<unknown>, string]> = [
  ['an error', (t, _$, turn) => t.end(turn, REPORT, 'error'), 'lượt bị lỗi'],
  ['an interruption', (t, _$, turn) => t.end(turn, '', 'aborted'), 'lượt bị ngắt'],
  ['a refusal', (t, _$, turn) => t.end(turn, '', 'refusal'), 'lượt bị lỗi'],
  ['a question', (t, _$, turn) => t.end(turn, `${REPORT}\nLàm tiếp nhé?`), 'Claude hỏi bạn'],
  ['Esc', (_t, $) => $.session.stop({ isTurnRunning: true } as never), 'bị dừng bằng Esc'],
  ['a prompt of the user\'s', (_t, $) => say($, 'khoan'), 'bạn nhập câu mới'],
  ['a prompt whose origin has no name', (_t, $) => say($, 'khoan', { kind: 'unclassified' }), 'bạn nhập câu mới'],
  ['a permission dialog', (_t, $) => $.classic.PermissionRequest({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: {} } as never), 'chờ bạn duyệt'],
]
for (const [name, act, why] of ENDS)
  test(`${name} ends the shift, and nothing more is sent`, async ($, on) => {
    const t = await boot($, on, 2)
    await run($, 'start')
    await t.clock.advance(REST)
    const turn = await t.begin()
    await act(t, $, turn)
    await t.clock.settle()
    const { title, items } = await shown($)
    expect(title).toBe(`Ca đêm  0 / 2 xong, dừng: ${why}`)
    expect([items[0]?.startsWith('✗ việc 1'), items[1]]).toEqual([true, '○ việc 2'])
    await t.end(turn)
    await t.clock.advance(LATER)
    expect(nights(t.seen)).toHaveLength(1)
  })

test('a rewind between two items ends the shift: what was sent is not sent again', async ($, on) => {
  const { clock, seen, begin, end } = await boot($, on, 2)
  await run($, 'start')
  await clock.advance(REST)
  await end(await begin())
  await $.session.load({ id: 'self', messages: [] } as never)
  await clock.settle()
  await clock.advance(LATER)
  expect(nights(seen)).toHaveLength(1)
  expect((await shown($)).title).toContain('cuộc trò chuyện đã đổi')
})

test('a watch that would change production is refused in an item\'s turn like a command', { options: { prodPattern: 'db\\.example\\.com' } }, async ($, on) => {
  const { clock, begin } = await boot($, on, 1)
  await run($, 'start')
  await clock.advance(REST)
  await begin()
  const verdict = (await $.tool.check({ tool: 'Monitor', input: { command: 'psql -h db.example.com -c "delete from t"' } } as never)) as { decision: string }
  expect(verdict.decision).toBe('deny')
})

test('a prompt the user types between two looks, before the first item, ends the shift too', async ($, on) => {
  const { clock, seen } = await boot($, on, 1)
  await run($, 'start')
  await clock.advance(10 * SEC)
  await say($, 'à khoan')
  await clock.advance(LATER)
  expect(nights(seen)).toHaveLength(0)
})

test('a prompt that comes while the next item is being checked stops it before it is sent', async ($, on) => {
  const { clock, seen } = await boot($, on, 1)
  await run($, 'start')
  let isTyped = false
  seen.onLook = async () => {
    if (isTyped || clock.now() < NOW + 20 * SEC) return
    isTyped = true
    await say($, 'khoan đã')
  }
  await clock.advance(LATER)
  expect([isTyped, nights(seen).length]).toEqual([true, 0])
})

test('the wake-up of a watch in the middle of a shift is no item', async ($, on) => {
  const { clock, seen, begin, end } = await boot($, on, 2)
  await run($, 'start')
  await clock.advance(REST)
  await end(await begin())
  await say($, 'News from a watch: merged', { kind: 'plugin', name: 'task-progress' })
  const wake = await begin()
  expect((await shown($)).title).toContain('Ca đêm  1 / 2')
  await clock.advance(LATER)
  expect(nights(seen)).toHaveLength(1)
  await end(wake, 'Đã ghi nhận.')
  expect((await shown($)).items).toEqual(['✓ việc 1', '○ việc 2'])
  await clock.advance(REST)
  expect(nights(seen)).toHaveLength(2)
})

test('a wake-up whose turn begins before that of an item already sent is not taken for it', async ($, on) => {
  const { clock, seen, begin, end } = await boot($, on, 1)
  await run($, 'start')
  await clock.advance(REST)
  expect(nights(seen)).toHaveLength(1)
  const wake = await begin('News from a watch: merged')
  await clock.advance(6 * MIN)
  await end(wake, 'Đã ghi nhận.')
  await clock.advance(TICK)
  expect((await shown($)).items).toEqual(['● việc 1'])
  await end(await begin(nights(seen)[0]?.text))
  expect((await shown($)).items).toEqual(['✓ việc 1'])
  await clock.advance(REST)
  expect([nights(seen).length, seen.aborted.length]).toEqual([1, 0])
})

test('the cap on items holds, for adding while it runs too', { options: { nightMaxItems: 2 } }, async ($, on) => {
  const { clock, seen, begin, end } = await boot($, on, 1)
  await run($, 'start')
  await clock.advance(REST)
  const first = await begin()
  expect(await run($, 'add việc 2')).toContain('việc 2')
  expect(await run($, 'add việc 3')).toContain('đủ 2 việc')
  await end(first)
  expect(await run($, 'add việc 3')).toContain('đủ 2 việc')
  await run($, 'drop 1')
  expect(await run($, 'add việc 3')).toContain('Đã thêm')
  await clock.advance(REST)
  await end(await begin())
  await clock.advance(LATER)
  expect(nights(seen)).toHaveLength(2)
  expect((await shown($)).title).toContain('dừng: đủ 2 việc của một ca')
})

test('at the 5-hour cap it waits for the reset, and goes on only after a reading of the new window', async ($, on) => {
  const { clock, seen, begin, end } = await boot($, on, 2)
  const reset = NOW + 6 * MIN
  seen.five = { percent: 30, resetsAt: reset }
  await clock.advance(TICK)
  await run($, 'start')
  await clock.advance(REST)
  const turn = await begin()
  seen.five = { percent: 81, resetsAt: reset }
  await end(turn)
  await clock.advance(REST)
  expect((await shown($)).title).toBe('Ca đêm  1 / 2, chờ reset 5m')
  // the reset alone sends nothing: the figure is still the old window's
  await clock.set(reset + 2 * MIN)
  expect([nights(seen).length, (await shown($)).title]).toEqual([1, 'Ca đêm  1 / 2, chờ số hạn mức mới'])
  seen.five = { percent: 1, resetsAt: reset + 5 * HOUR }
  await clock.advance(2 * TICK)
  expect(nights(seen)).toHaveLength(2)
})

test('an old figure after the reset sends nothing, and the shift says why it ends', async ($, on) => {
  const { clock, seen } = await boot($, on, 1)
  seen.five = { percent: 90, resetsAt: NOW + MIN }
  await clock.advance(TICK)
  await run($, 'start')
  await clock.set(NOW + 2 * MIN)
  expect((await shown($)).title).toBe('Ca đêm  0 / 1, chờ số hạn mức mới')
  // as if the window had ended 16 minutes ago
  seen.five = { percent: 90, resetsAt: NOW - 14 * MIN }
  await clock.advance(2 * TICK)
  expect([nights(seen).length, (await shown($)).title]).toEqual([0, 'Ca đêm  0 / 1 xong, dừng: chưa có số hạn mức sau reset'])
})

test('without a quota reading it does not start, and stops when the reading is lost', async ($, on) => {
  const { clock, seen, begin, end } = await boot($, on, 2)
  await run($, 'start')
  await clock.advance(REST)
  const turn = await begin()
  seen.five = undefined
  await end(turn)
  await clock.advance(REST)
  expect((await shown($)).title).toContain('dừng: không đọc được hạn mức')
  expect(await run($, 'start')).toContain('chưa có số hạn mức mới')
  await clock.advance(LATER)
  expect(nights(seen)).toHaveLength(1)
})

test('late begins in the last 90 minutes of the window', async ($, on) => {
  const { clock, seen } = await boot($, on, 1)
  seen.five = { percent: 20, resetsAt: NOW + 92 * MIN }
  await clock.advance(TICK)
  const ui = await mountPane($)
  await ui.press({ key: 'night-late' })
  await ui.unmount()
  await clock.set(NOW + MIN)
  expect([nights(seen).length, (await shown($)).title]).toEqual([0, 'Ca đêm  0 / 1, chờ gần giờ reset (1h31m)'])
  await clock.advance(MIN + TICK)
  expect(nights(seen)).toHaveLength(1)
})

const QUEUE = { plugin: 'task-progress', key: 'night' } as const
/** What a resume brings back: the queue, kept with the conversation, and nothing of the run. */
function restore(on: On, queue: unknown): void {
  let isWritten = false
  on('state.get', QUEUE, (_$, e, next) => (isWritten ? next(e) : ({ value: { value: queue, version: 0 } } as never)))
  on('state.set', QUEUE, (_$, e, next) => {
    isWritten = true

    return next(e)
  })
}
const stored = (owner: string): NightQueue => ({ ...EMPTY_QUEUE, owner, isRunning: true, items: [{ id: 'a', text: 'việc 1', state: 'running', note: '' }, { id: 'b', text: 'việc 2', state: 'waiting', note: '' }] })

test('a shift that ran when the process ended is not taken up again: it shows as stopped', async ($, on) => {
  restore(on, stored('self'))
  const { clock, seen } = await boot($, on)
  await clock.advance(LATER)
  expect(seen.prompts).toHaveLength(0)
  expect(await shown($)).toEqual({ title: 'Ca đêm  0 / 2 xong, dừng: phiên đã khởi động lại', items: ['✗ việc 1  phiên đã khởi động lại', '○ việc 2'] })
})

test('the queue of another session is neither shown nor run', async ($, on) => {
  restore(on, stored('other'))
  const { clock, seen } = await boot($, on)
  expect((await shown($)).title).toBe('')
  expect(await run($, 'list')).toContain('Hàng đợi trống')
  expect(await run($, 'start')).toContain('Hàng đợi trống')
  await clock.advance(LATER)
  expect(seen.prompts).toHaveLength(0)
})

test('a queue whose kept text was tampered with reads as empty', async ($, on) => {
  restore(on, { owner: 'self', items: 'rm', isRunning: 1 })
  await boot($, on)
  expect(await run($, 'list')).toContain('Hàng đợi trống')
  expect(await run($, 'add việc 1')).toContain('Đã thêm việc 1')
})

test('only the queue is kept with the conversation, never the permission to run', async ($, on) => {
  const kept = new Set<string>()
  on('state.set', (_$, e, next) => {
    const { key, lasts } = e as unknown as { key: string; lasts?: string }
    if (lasts === 'transcript') kept.add(key)

    return next(e)
  })
  const { clock, begin, end } = await boot($, on, 1)
  await run($, 'start')
  await clock.advance(REST)
  await end(await begin())
  await clock.advance(REST)
  expect([...kept]).toEqual(['night'])
})

test('the end of the conversation ends its shift, and a /clear empties the queue', async ($, on) => {
  const { clock, seen } = await boot($, on, 2)
  await run($, 'start')
  await clock.advance(REST)
  await $.session.end({ sessionId: 'self', reason: 'clear' } as never)
  await clock.advance(LATER)
  expect(nights(seen)).toHaveLength(1)
  expect(await run($, 'list')).toContain('Hàng đợi trống')
})

test('the stop button ends the shift and lets the turn at work finish', async ($, on) => {
  const { clock, seen, begin, end } = await boot($, on, 2)
  const ui = await mountPane($)
  await ui.press({ key: 'night-start' })
  await clock.advance(REST)
  const turn = await begin()
  await ui.redraw()
  await ui.press({ key: 'night-stop' })
  await ui.unmount()
  expect(seen.toasts.join()).toContain('vẫn chạy nốt')
  await clock.advance(REST)
  // the turn it left running still counts
  seen.usd += 2
  await end(turn)
  await clock.advance(TICK)
  expect(await run($, 'list')).toContain('Ước tính $2.00')
  await clock.advance(LATER)
  expect([nights(seen).length, seen.aborted.length]).toEqual([1, 0])
})

const SHOWN: ReadonlyArray<[string, ($: Engine) => Promise<unknown>, string]> = [
  ['a queue that waits', async () => undefined, 'Bắt đầu'],
  ['a running shift', $ => run($, 'start'), 'Dừng'],
]
for (const [name, act, button] of SHOWN)
  test(`${name} never pushes the pane over its height, with the advice, a long list and other sessions beside it`, async ($, on) => {
    const { clock, seen } = await boot($, on, 5)
    seen.hasOthers = true
    await clock.advance(TICK)
    await $.tool.call({ tool: 'mcp__task-progress__progress', tasks: Array.from({ length: 20 }, (_, i) => ({ subject: `todo ${i}`, status: 'pending' })) } as never)
    await act($)
    let hasOthers = false
    for (const bodyColumns of [26, 98])
      for (const bodyRows of [14, 16, 17, 19, 21, 23, 24, 25, 27, 29, 31, 33, 36, 40, 50]) {
        const ui = await mountPane($, bodyRows, bodyColumns)
        const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
        const rows = contentRows((await ui.drawn()) as unknown as Drawn)
        await ui.unmount()
        hasOthers ||= texts.some(t => t.startsWith('other 1'))
        if (rows > bodyRows) throw new Error(`${rows} rows in a pane of ${bodyRows} by ${bodyColumns}`)
        const has = [texts.some(t => t.startsWith('Ca đêm')), texts.some(t => t.trim() === button)]
        if (bodyRows >= 16) expect([bodyRows, ...has]).toEqual([bodyRows, true, true])
      }
    expect(hasOthers).toBe(true)
  })
