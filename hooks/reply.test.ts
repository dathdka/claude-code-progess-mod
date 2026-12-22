import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { sendTyped } from './reply'

type Submitted = { text: string; asUser?: boolean }

/** A session whose prompts are recorded; `hold` keeps them on their way until it resolves. */
function mockSession(on: On, options: { hold?: Promise<void>; isRefused?: boolean } = {}) {
  const sent: Submitted[] = []
  const toasts: string[] = []
  mock.clock(on, { now: 1_700_000_000_000 })
  mock.env(on, { TERM: 'xterm-256color' })
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_$, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_$, e) => ({ text: e.answer }))
  on('session.stop', (_$, e) => ({ isTurnRunning: e.isTurnRunning }))
  on('prompt.submit', async (_$, e) => {
    sent.push({ text: e.text, asUser: (e.origin as { asUser?: boolean } | undefined)?.asUser })
    if (options.isRefused) throw new Error('refused')
    await options.hold

    return { text: e.text }
  })

  return { sent, toasts }
}

const mountPane = ($: Engine, bodyRows = 40) =>
  $.ui.mount({
    plugin: 'task-progress',
    surface: 'terminal',
    component: 'Pane',
    props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns: 60, scroll: { bodyRows } },
    requestId: 'task-progress',
  } as never)
const turnEnd = { answer: 'xong', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as never

test('a quick reply is sent as the person\'s own prompt', async ($, on) => {
  const { sent } = mockSession(on)
  const ui = await mountPane($)
  await ui.press({ key: 'quick-duyệt' })
  expect(sent).toEqual([{ text: 'duyệt', asUser: true }])
  await ui.unmount()
})

test('the field sends what was typed, trimmed, and is empty afterwards; blank text sends nothing', async ($, on) => {
  const { sent } = mockSession(on)
  const ui = await mountPane($)
  await ui.input({ key: 'reply-0', text: '   ' })
  expect(sent).toEqual([])
  await ui.input({ key: 'reply-0', text: ' chọn A, bỏ B ' })
  expect(sent.map(s => s.text)).toEqual(['chọn A, bỏ B'])
  expect(await ui.find({ key: 'reply-0' })).toBeUndefined()
  expect(await ui.find({ key: 'reply-1' })).toBeDefined()
  await ui.unmount()
})

test('a quick reply is refused while a turn runs, so it never answers a question not yet asked', async ($, on) => {
  const { sent, toasts } = mockSession(on)
  const ui = await mountPane($)
  await $.turn.start({ text: 'làm đi', turnId: 't' } as never)
  await ui.press({ key: 'quick-ok' })
  expect(sent).toEqual([])
  expect(toasts.length).toBe(1)

  await $.turn.complete(turnEnd)
  await ui.press({ key: 'quick-ok' })
  expect(sent.map(s => s.text)).toEqual(['ok'])
  await ui.unmount()
})

test('a subagent\'s turn does not hold the quick replies back, and Stop frees them', async ($, on) => {
  const { sent } = mockSession(on)
  const ui = await mountPane($)
  await $.turn.start({ text: 'x', turnId: 's', agentId: 'a1' } as never)
  await ui.press({ key: 'quick-A' })
  await $.turn.start({ text: 'x', turnId: 't' } as never)
  await $.session.stop({ isTurnRunning: true, source: 'user' } as never)
  await ui.press({ key: 'quick-B' })
  expect(sent.map(s => s.text)).toEqual(['A', 'B'])
  await ui.unmount()
})

test('while a reply waits to be sent the field says so and a second one is refused', async ($, on) => {
  let release = () => {}
  const { sent, toasts } = mockSession(on, { hold: new Promise<void>(resolve => (release = resolve)) })
  const ui = await mountPane($)
  await ui.input({ key: 'reply-0', text: 'chạy test' })
  await ui.redraw()
  expect((await ui.find({ key: 'reply-1' }))?.props.placeholder).toBe('Chờ gửi: chạy test')
  await ui.press({ key: 'quick-ok' })
  expect(sent.length).toBe(1)
  expect(toasts.length).toBe(1)
  release()
  await ui.unmount()
})

test('a quick reply leaves the text being typed in the field alone', async ($, on) => {
  mockSession(on)
  const ui = await mountPane($)
  await ui.press({ key: 'quick-ok' })
  await ui.redraw()
  expect(await ui.find({ key: 'reply-0' })).toBeDefined()
  await ui.unmount()
})

test('a typed reply that is refused is put back in the field', async ($, on) => {
  const { toasts } = mockSession(on, { isRefused: true })
  const ui = await mountPane($)
  await ui.input({ key: 'reply-0', text: 'một câu dài' })
  await ui.redraw()
  const fields = await ui.findAll({ type: 'Input' })
  expect(fields.map(f => f.props.value)).toEqual(['một câu dài'])
  expect(toasts.length).toBe(1)
  await ui.unmount()
})

test('the typed reply is on its way before the field handler returns, or it would not count as the person\'s own', async () => {
  const calls: string[] = []
  const engine = { prompt: { submit: async (e: { text: string }) => calls.push(e.text) } }
  void sendTyped(engine as never, 'ngay')
  expect(calls).toEqual(['ngay'])
})

test('a prompt that is refused says so, and the next one can be sent', async ($, on) => {
  const { sent, toasts } = mockSession(on, { isRefused: true })
  const ui = await mountPane($)
  await ui.press({ key: 'quick-ok' })
  expect(toasts[0]).toContain('Chưa gửi được')
  await ui.press({ key: 'quick-ok' })
  expect(sent.length).toBe(2)
  await ui.unmount()
})

test('a pane with few rows gives the reply part up before the list', async ($, on) => {
  mockSession(on)
  const ui = await mountPane($, 7)
  expect(await ui.find({ key: 'quick-ok' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /Chưa có việc nào/ })).toBeDefined()
  await ui.unmount()
})

test('the field is painted with a colour of the person\'s theme, like the text they type in it', async ($, on) => {
  mockSession(on)
  const ui = await mountPane($)
  const backgrounds = (await ui.findAll({ type: 'Box' })).map(b => b.props.backgroundColor).filter(c => c !== undefined)
  expect(backgrounds).toEqual(['#171d27', 'userMessageBackground'])
  await ui.unmount()
})
