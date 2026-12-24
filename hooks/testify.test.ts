import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { Claim } from '../types'
import { provePrompt, witnessRows } from './testify'

const NOW = 1_700_000_000_000
const LONG = `All 40 tests pass and the page was opened in a browser. ${'It took a while. '.repeat(25)}`
const missing: Claim = { text: 'The page was opened in a browser', verdict: 'missing', entry: 0 }
const CLAIMS = JSON.stringify({ claims: [{ claim: 'All 40 tests pass', verdict: 'proven', entry: 2, quote: '40 passed' }, { claim: missing.text, verdict: 'missing', entry: 0, quote: '' }] })
const FAIR = '{"rulings":[{"number":1,"isFair":true}]}'

test('a row says the claim and why, the reason only where it fits, at most three rows', () => {
  const text = (width: number) => witnessRows([missing], width)[0]?.cells.map(c => c.text).join('')
  expect(text(60)).toBe('✗ The page was opened in a browser  không thấy bằng chứng')
  expect(text(30)).toBe('✗ The page was opened in a br…')
  expect((text(30) ?? '').length).toBeLessThanOrEqual(31)
  expect(witnessRows(Array.from({ length: 5 }, () => missing), 60)).toHaveLength(3)
  expect(provePrompt({ ...missing, verdict: 'contradicted' })).toContain('trái với lệnh đã chạy')
})

type World = { asked: Array<{ model: string; prompt: string }>; replies: Record<string, unknown>; fills: string[]; gate: Promise<void>; used: number; past: object[] }
function world(on: On): World {
  const seen: World = { asked: [], replies: { haiku: CLAIMS, sonnet: FAIR }, fills: [], gate: Promise.resolve(), used: 10, past: [] }
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('env.get', (_$, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.id', () => ({ value: 'self' }))
  on('session.end', () => ({ sessionId: 'self' }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('command.register', () => ({ value: { isRegistered: true } }) as never)
  on('tool.register', () => ({ value: { isRegistered: true } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('session.usage', () => ({ value: { rateLimits: [{ kind: 'five_hour', percentUsed: seen.used, resetsAt: new Date(NOW + 3_600_000).toISOString() }] } }) as never)
  on('fs.write', () => ({ value: undefined }) as never)
  on('fs.list', () => ({ value: [] }) as never)
  on('prompt.submit', (_$, e) => ({ text: e.text }) as never)
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }) as never)
  on('prompt.fill', (_$, e) => {
    seen.fills.push(e.text)

    return { isFilled: true } as never
  })
  on('session.messages', () => ({ value: seen.past }) as never)
  on('tool.call', { tool: 'TodoWrite' }, () => ({ result: 'ok' }) as never)
  on('turn.start', (_$, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', (_$, e) => ({ text: e.answer }) as never)
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: 'Tests: 40 passed', stderr: '' } }) as never)
  on('model.complete', async (_$, e) => {
    seen.asked.push({ model: e.model, prompt: e.prompt })
    await seen.gate
    const text = seen.replies[e.model]

    return { value: text === undefined ? { isAnswered: false, reason: 'api-error' } : { isAnswered: true, text, usage: {}, model: e.model } } as never
  })

  return seen
}
const mountPane = ($: Engine) =>
  $.ui.mount({ plugin: 'task-progress', surface: 'terminal', component: 'Pane', props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns: 70, scroll: { bodyRows: 50 } } as never, requestId: 'task-progress' })

async function answered($: Engine, on: On, answer: string, { calls = 1, change = (_: World): void => undefined } = {}) {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  change(seen)
  await $.session.start({ cwd: '/work', source: 'startup' } as never)
  await $.prompt.submit({ text: 'fix the search', origin: { kind: 'composer' } } as never)
  for (let i = 0; i < calls; i += 1) await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  await $.turn.complete({ answer, turnId: 't1', reason: 'answer' } as never)
  const ui = await mountPane($)
  const shows = async (text: RegExp) => {
    await clock.settle()
    await ui.redraw()

    return (await ui.find({ type: 'Text', text })) !== undefined
  }

  return { clock, seen, shows, ui }
}

test('a claim without evidence is shown once the second model agrees, and a press asks for the proof without sending', async ($, on) => {
  const { seen, shows, ui } = await answered($, on, LONG)
  expect(await shows(/The page was opened/)).toBe(true)
  expect(await shows(/All 40 tests pass/)).toBe(false)
  expect(seen.asked.map(a => a.model)).toEqual(['haiku', 'sonnet'])
  expect(seen.asked[0]?.prompt).toContain('#1 the user wrote: fix the search')
  expect(seen.asked[0]?.prompt).toContain('40 passed')
  await ui.press({ key: 'claim-0' } as never)
  expect(seen.fills).toEqual([provePrompt(missing)])
})

test('a claim the second model does not uphold is not shown, nor one it could not be asked about', async ($, on) => {
  const { shows } = await answered($, on, LONG, { change: w => (w.replies.sonnet = '{"rulings":[{"number":1,"isFair":false}]}') })
  expect(await shows(/The page was opened/)).toBe(false)
})

test('the rows go when the next turn starts', async ($, on) => {
  const { shows } = await answered($, on, LONG)
  expect(await shows(/The page was opened/)).toBe(true)
  await $.turn.start({ text: 'go on', turnId: 't2' } as never)
  expect(await shows(/The page was opened/)).toBe(false)
})

test('a reply that comes after the next turn started is dropped', async ($, on) => {
  let open = (): void => undefined
  const { shows } = await answered($, on, LONG, { change: w => (w.gate = new Promise(resolve => (open = resolve))) })
  await $.turn.start({ text: 'go on', turnId: 't2' } as never)
  open()
  expect(await shows(/The page was opened/)).toBe(false)
})

test('no model is asked about a short answer, or one given without a call', async ($, on) => {
  const { seen, clock } = await answered($, on, 'Done.')
  await clock.settle()
  expect(seen.asked).toHaveLength(0)
  await $.prompt.submit({ text: 'and why?', origin: { kind: 'composer' } } as never)
  await $.turn.complete({ answer: LONG, turnId: 't2', reason: 'answer' } as never)
  await clock.settle()
  expect(seen.asked).toHaveLength(0)
})

test('with the 5-hour quota nearly used up no model is asked', async ($, on) => {
  const { seen, clock } = await answered($, on, LONG, { change: w => (w.used = 90) })
  await clock.settle()
  expect(seen.asked).toHaveLength(0)
})

test('switched off no model is asked', { options: { isWitnessOn: false } }, async ($, on) => {
  const { seen, clock } = await answered($, on, LONG)
  await clock.settle()
  expect(seen.asked).toHaveLength(0)
})

test('the second model is not asked when the next turn has begun', async ($, on) => {
  let open = (): void => undefined
  const { seen, clock } = await answered($, on, LONG, { change: w => (w.gate = new Promise(resolve => (open = resolve))) })
  await $.turn.start({ text: 'go on', turnId: 't2' } as never)
  open()
  await clock.settle()
  expect(seen.asked.map(a => a.model)).toEqual(['haiku'])
})

test('a conversation taken up again is told as one whose start is not on the record, a cleared one is not', async ($, on) => {
  const { seen, clock } = await answered($, on, LONG, { change: w => (w.past = [{ role: 'user', text: 'earlier' }]) })
  await clock.settle()
  expect(seen.asked[0]?.prompt).toContain('the conversation began before this record')
  await $.session.end({ reason: 'clear', sessionId: 'self' } as never)
  await $.prompt.submit({ text: 'new work', origin: { kind: 'composer' } } as never)
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  await $.turn.complete({ answer: LONG, turnId: 't3', reason: 'answer' } as never)
  await clock.settle()
  expect(seen.asked.at(-1)?.prompt).not.toContain('older entries are not shown')
})

test('an update of the task list is on the record, but alone it is no work to check', async ($, on) => {
  const { seen, clock } = await answered($, on, LONG, { calls: 0 })
  await $.prompt.submit({ text: 'note it', origin: { kind: 'composer' } } as never)
  await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'write the notes', status: 'pending', activeForm: 'x' }] } as never)
  await $.turn.complete({ answer: LONG, turnId: 't2', reason: 'answer' } as never)
  await clock.settle()
  expect(seen.asked).toHaveLength(0)
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  await $.turn.complete({ answer: LONG, turnId: 't3', reason: 'answer' } as never)
  await clock.settle()
  expect(seen.asked[0]?.prompt).toContain('write the notes')
})
