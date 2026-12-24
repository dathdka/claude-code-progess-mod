import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const NOW = 1_700_000_000_000
const MIN = 60_000
const PLAN = '/work/docs/plans/demo.md'
const PLAN_TEXT = '# Demo plan\n\n### Task 1: Add the table\n\n- [ ] write it\n'
const COMMAND = 'task-progress-council'
const ballot = (vote: string, text = '') => JSON.stringify({ vote, points: text === '' ? [] : [{ severity: 'high', text, place: 'Task 1' }] })

type Seen = { spawned: Array<{ subagentType: string; prompt: string; id: string }>; alive: string[]; filled: string[]; delivered: string[]; registered: string[]; deny: boolean; isBroken: boolean }

function world(on: On): Seen {
  const seen: Seen = { spawned: [], alive: [], filled: [], delivered: [], registered: [], deny: false, isBroken: false }
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('env.get', (_$, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.id', () => ({ value: 'self' }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('command.register', () => ({ value: { isRegistered: true } }) as never)
  on('tool.register', () => ({ value: { isRegistered: true } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('session.usage', () => ({ value: {} }) as never)
  on('fs.write', () => ({ value: undefined }) as never)
  on('fs.list', () => ({ value: [] }) as never)
  on('fs.read', (_$, e) => ({ value: e.path === PLAN ? PLAN_TEXT : '' }) as never)
  on('fs.stat', (_$, e) => ({ value: { kind: e.path === PLAN ? 'file' : 'other' } }) as never)
  on('turn.complete', (_$, e) => ({ text: e.answer }) as never)
  on('prompt.read', () => ({ value: { text: '' } }) as never)
  on('prompt.fill', (_$, e) => {
    seen.filled.push(e.text)

    return { isFilled: true } as never
  })
  on('agent.register', (_$, e) => {
    seen.registered.push(JSON.stringify(e))

    return { value: { agent: `task-progress:${(e as unknown as { name: string }).name}` } } as never
  })
  on('agent.spawn', (_$, e) => {
    if (seen.deny) return { deny: 'no room' }
    const id = `agent-${seen.spawned.length}`
    // the test kit hands the hook beneath the Agent tool's own spelling
    const type = (e as unknown as { subagent_type?: string }).subagent_type ?? e.subagentType
    seen.spawned.push({ subagentType: type, prompt: e.prompt, id })
    seen.alive.push(id)

    // the test kit reads a spawn's answer from the Agent tool's own result
    return { model: 'sonnet', result: { status: 'async_launched', agentId: id, resolvedModel: 'sonnet' } } as never
  })
  on('state.set', (_$, e, next) => {
    if (seen.isBroken && (e as { key?: string }).key === 'council') return { deny: 'broken' } as never

    return next(e)
  })
  on('agent.list', () => ({ value: seen.alive.map(id => ({ id, status: 'running' })) }) as never)
  on('agent.report', (_$, e) => {
    seen.delivered.push(e.agentId)

    return { text: e.text }
  })

  return seen
}

async function start($: Engine, on: On) {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  await $.session.start({ cwd: '/work', source: 'startup' } as never)
  await clock.settle()
  const run = async (args = PLAN, kind = 'composer') => {
    const said = await $.command.run({ command: COMMAND, args, origin: { kind } } as never)
    await clock.settle()

    return said as { text?: string }
  }
  const ui = await $.ui.mount({ plugin: 'task-progress', surface: 'terminal', component: 'Pane', props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns: 60, scroll: { bodyRows: 50 } } as never, requestId: 'task-progress' })
  const shows = async (text: RegExp) => {
    await clock.settle()
    await ui.redraw()

    return (await ui.find({ type: 'Text', text })) !== undefined
  }
  const press = async (key: string) => {
    await ui.redraw()
    await ui.press({ key })
    await clock.settle()
  }
  const report = async (agentId: string, text: string, status = 'completed') => {
    const said = await $.agent.report({ agentId, text, status, subagentType: 'task-progress:council-breaker' } as never)
    await clock.settle()

    return said as { consumed?: string; text?: string }
  }
  const finish = async (agentId: string, answer: string, reason = 'answer') => {
    await $.turn.complete({ agentId, answer, reason, turnId: agentId } as never)
    await clock.settle()
  }

  return { clock, seen, run, shows, press, report, finish }
}

test('the command starts three members with read tools only, and the pane counts them in', async ($, on) => {
  const { seen, run, shows, press } = await start($, on)
  expect((await run()).text).toContain('3 agent')
  expect(seen.spawned.map(s => s.subagentType)).toEqual(['task-progress:council-breaker', 'task-progress:council-minimalist', 'task-progress:council-operator'])
  for (const spawned of seen.spawned) expect(spawned.prompt).toContain(PLAN)
  expect(seen.registered).toHaveLength(3)
  for (const spec of seen.registered.map(s => JSON.parse(s) as { tools: string[]; model: string; maxTurns: number })) expect([spec.tools, spec.model, spec.maxTurns]).toEqual([['Read', 'Grep', 'Glob'], 'sonnet', 25])
  expect(await shows(/Hội đồng: 0 \/ 3 phiếu/)).toBe(true)
  await press('council-start')
  expect((await run()).text).toContain('đang chạy')
  expect(seen.spawned).toHaveLength(3)
})

test('the members are hidden from the model', async ($, on) => {
  on('agent.offer', () => ({ isOffered: true }))
  const offered = async (agent: string) => (await $.agent.offer({ agent, description: '', source: 'plugin' } as never) as { isOffered: boolean }).isOffered
  for (const role of ['breaker', 'minimalist', 'operator']) expect(await offered(`task-progress:council-${role}`)).toBe(false)
  expect(await offered('Explore')).toBe(true)
})

test('reports of members are taken and counted, those of others pass untouched', async ($, on) => {
  const { seen, run, shows, press, report, finish } = await start($, on)
  await run()
  expect((await report('agent-0', ballot('stop', 'Mất dữ liệu cũ'))).consumed).toBeDefined()
  // the ballot came by the hand-back alone for one member, and by the turn alone for another
  await finish('agent-1', ballot('go'))
  await finish('agent-2', 'Report handed back.')
  await report('agent-2', ballot('fix', 'Không có rollback'))
  expect((await report('other', 'hello')).consumed).toBeUndefined()
  expect(seen.delivered).toEqual(['other'])
  expect(await shows(/P Phá hoại: dừng/)).toBe(true)
  expect(await shows(/T Tối giản: ổn/)).toBe(true)
  expect(await shows(/V Vận hành: cần sửa/)).toBe(true)
  expect(await shows(/PV \(\+1\) cao · Mất dữ liệu cũ/)).toBe(true)
  await press('council-point:0')
  expect(seen.filled[0]).toContain('Mất dữ liệu cũ')
})

test('a failed member, a reply that is not JSON and a refused spawn are lost votes', async ($, on) => {
  const { seen, run, shows, report, finish } = await start($, on)
  await run()
  await report('agent-0', '', 'failed')
  await finish('agent-1', '', 'aborted')
  await report('agent-2', 'I think it is fine.')
  expect(await shows(/P Phá hoại: mất phiếu \(agent lỗi\)/)).toBe(true)
  expect(await shows(/T Tối giản: mất phiếu \(bị dừng\)/)).toBe(true)
  expect(await shows(/V Vận hành: mất phiếu \(không đọc được\)/)).toBe(true)
  seen.deny = true
  await run()
  expect(await shows(/mất phiếu \(không khởi động được\)/)).toBe(true)
})

test('after 10 minutes a silent member is a lost vote, and its late report is still taken', { timeoutMs: 30_000 }, async ($, on) => {
  const { clock, seen, run, shows, report } = await start($, on)
  await run()
  await clock.advance(11 * MIN)
  expect(await shows(/mất phiếu \(quá giờ\)/)).toBe(true)
  expect((await report('agent-0', ballot('go'))).consumed).toBeDefined()
  expect(await shows(/P Phá hoại: mất phiếu/)).toBe(true)
  await run()
  expect((await report('agent-1', ballot('go'))).consumed).toBeDefined()
  expect(seen.delivered).toEqual([])
})

test('after a reload nobody is started again, and members that are gone show as cut off', async ($, on) => {
  const { clock, seen, run, shows } = await start($, on)
  await run()
  seen.alive = ['agent-0']
  await $.session.start({ cwd: '/work', source: 'startup' } as never)
  await clock.settle()
  expect(seen.spawned).toHaveLength(3)
  expect(await shows(/Hội đồng: 2 \/ 3 phiếu/)).toBe(true)
  expect(await shows(/T Tối giản: mất phiếu \(bị cắt ngang\)/)).toBe(true)
})

test('only a clean path that exists and only the person starts it', async ($, on) => {
  const { seen, run } = await start($, on)
  expect((await run('plans/demo.md')).text).toContain('tuyệt đối')
  expect((await run('/work/docs/plans/none.md')).text).toContain('Không thấy')
  expect((await run('')).text).toContain('Chưa có plan')
  expect((await run(PLAN, 'peer')).text).toContain('Chỉ')
  expect(seen.spawned).toHaveLength(0)
})

test('a plan given by path and not followed is shown, and the button reviews it again', async ($, on) => {
  const { seen, run, shows, press, finish } = await start($, on)
  await run()
  for (const id of ['agent-0', 'agent-1', 'agent-2']) await finish(id, ballot('go'))
  expect(await shows(/Không ai nêu ý nào/)).toBe(true)
  await press('council-start')
  expect(seen.spawned).toHaveLength(6)
  expect(seen.spawned[5]?.prompt).toContain(PLAN)
})

test('a report stays out of the conversation even when it cannot be counted', async ($, on) => {
  const { seen, run, report } = await start($, on)
  await run()
  seen.isBroken = true
  expect((await report('agent-0', ballot('go'))).consumed).toBeDefined()
  expect(seen.delivered).toEqual([])
})

test('in a full pane with other sessions and repositories the points stay in sight', async ($, on) => {
  const { run, shows, finish } = await start($, on)
  await run()
  for (const id of ['agent-0', 'agent-1', 'agent-2']) await finish(id, ballot('fix', `ý của ${id}`))
  expect(await shows(/ý của agent-0/)).toBe(true)
})
