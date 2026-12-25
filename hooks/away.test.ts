import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { EMPTY_AWAY, changeText, clipAnswer, isDue, parseSummary, returnLines, wrap } from './away'

const NOW = 1_700_000_000_000
const MIN = 60_000
const ONE_MINUTE = { resumeAfterMinutes: 1 }
const LONG = `Fixed the search. ${'It took a while to find. '.repeat(20)}Shall I push the branch?`

test('text wraps at words into at most two rows, the last one cut', () => {
  expect(wrap('one two three', 20, 2)).toEqual(['one two three'])
  expect(wrap('one two three four', 9, 2)).toEqual(['one two', 'three fo…'])
  expect(wrap('', 9, 2)).toEqual([])
  expect(wrap('abcdefghijkl', 5, 2)).toEqual(['abcd…'])
})

test('the reply of the model is read when it is the JSON asked for, control characters gone', () => {
  expect(parseSummary('{"did":"Sửa xong","need":"Duyệt push"}')).toEqual({ did: 'Sửa xong', need: 'Duyệt push' })
  expect(parseSummary('```json\n{"did":"a\\u001b[31mb","need":""}\n```')).toEqual({ did: 'a [31mb', need: '' })
  for (const bad of ['', 'Sure!', '[]', '{"did":""}', '{"did":3,"need":"x"}']) expect(parseSummary(bad)).toBeUndefined()
})

test('a long answer keeps its end, where the question stands', () => {
  const clipped = clipAnswer('', `${'x'.repeat(20_000)} the question?`)
  expect(clipped.endsWith('the question?')).toBe(true)
  expect(clipped.length).toBeLessThan(9000)
})

test('what changed counts the tasks finished since the prompt and what is not committed or pushed', () => {
  const repo = (touchedAt: number, changed: number, ahead: number) => ({ root: '/r', touchedAt, failures: 0, status: { branch: 'b', changed, ahead, behind: 0 } })
  const items = (done: string[], open: string[] = []) => [...done.map(label => ({ id: label, label, status: 'completed' as const })), ...open.map(label => ({ id: label, label, status: 'pending' as const }))]
  const away = { ...EMPTY_AWAY, promptAt: NOW, doneBefore: ['a', 'b', 'c', 'd'] }
  expect(changeText(away, items(['a', 'b', 'c', 'd', 'e', 'f', 'g'], ['h']), [repo(NOW + 1, 5, 2), repo(NOW - 1, 9, 9)])).toBe('3 việc xong (7 / 8), 5 file chưa commit, 2 commit chưa push')
  expect(changeText(away, items(['a', 'b', 'c', 'd'], ['h']), [])).toBe('')
  // a new list took the place of the one that was finished before the prompt
  expect(changeText(away, items(['x', 'y'], ['z']), [])).toBe('2 việc xong (2 / 3)')
})

test('the card is due once the session was idle long enough after its last turn', () => {
  expect(isDue({ ...EMPTY_AWAY, turnAt: NOW }, NOW + 10 * MIN, 10 * MIN)).toBe(true)
  expect(isDue({ ...EMPTY_AWAY, turnAt: NOW }, NOW + 9 * MIN, 10 * MIN)).toBe(false)
  expect(isDue(EMPTY_AWAY, NOW, 10 * MIN)).toBe(false)
})

test('the card has a title, a row per fact it knows, and none for one it does not', () => {
  const text = (lines: ReturnType<typeof returnLines>) => lines.map(l => l.map(c => c.text).join(''))
  const rows = text(returnLines({ did: 'Sửa xong', need: 'Duyệt push', changed: '' }, 42 * MIN, 40))
  expect(rows[0]).toMatch(/^Khi bạn quay lại ─+ 42m$/)
  expect(rows.slice(1)).toEqual(['Đã làm    Sửa xong', 'Cần bạn   Duyệt push'])
  expect(returnLines({ did: '', need: '', changed: '' }, MIN, 40)).toEqual([])
})

type Seen = { asked: string[]; reply: unknown }
function world(on: On): Seen {
  const seen: Seen = { asked: [], reply: { isAnswered: true, text: '{"did":"Sửa xong tìm kiếm","need":"Duyệt push branch"}', usage: {}, model: 'haiku' } }
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('env.get', (_$, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.id', () => ({ value: 'self' }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('command.register', () => ({ value: { isRegistered: true } }) as never)
  on('tool.register', () => ({ value: { isRegistered: true } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('session.usage', () => ({ value: {} }) as never)
  on('fs.write', () => ({ value: undefined }) as never)
  on('fs.list', () => ({ value: [] }) as never)
  on('prompt.submit', (_$, e) => ({ text: e.text }) as never)
  on('turn.start', () => ({}) as never)
  on('turn.complete', (_$, e) => ({ text: e.answer }) as never)
  on('model.complete', (_$, e) => {
    seen.asked.push(JSON.stringify(e))

    return { value: seen.reply } as never
  })

  return seen
}
const mountPane = ($: Engine) =>
  $.ui.mount({ plugin: 'task-progress', surface: 'terminal', component: 'Pane', props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns: 60, scroll: { bodyRows: 50 } } as never, requestId: 'task-progress' })
async function idle($: Engine, on: On, answer: string) {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  await $.session.start({ cwd: '/work', source: 'startup' } as never)
  await clock.settle()
  const ask = () => $.prompt.submit({ text: 'fix the search', origin: { kind: 'human' } } as never)
  await ask()
  await $.turn.complete({ answer, turnId: 't1' } as never)
  await clock.settle()
  const ui = await mountPane($)
  const shows = async (text: RegExp) => {
    await clock.settle()
    await ui.redraw()

    return (await ui.find({ type: 'Text', text })) !== undefined
  }

  return { clock, seen, shows, ask }
}

test('the card sums the last answer up once the session was idle, asks the model once, and goes on the next prompt', { options: ONE_MINUTE }, async ($, on) => {
  const { clock, seen, shows, ask } = await idle($, on, LONG)
  await clock.advance(MIN / 2)
  expect([seen.asked.length, await shows(/Khi bạn quay lại/)]).toEqual([0, false])
  await clock.advance(MIN)
  expect(await shows(/Khi bạn quay lại/)).toBe(true)
  expect(await shows(/Sửa xong tìm kiếm/)).toBe(true)
  expect(await shows(/Duyệt push branch/)).toBe(true)
  await clock.advance(MIN)
  expect(seen.asked).toHaveLength(1)
  expect(seen.asked[0]).toContain('haiku')
  await ask()
  expect(await shows(/Khi bạn quay lại/)).toBe(false)
})

test('a short answer needs no model', { options: ONE_MINUTE }, async ($, on) => {
  const { clock, seen, shows } = await idle($, on, 'Đã xong hết.')
  await clock.advance(1.5 * MIN)
  expect(await shows(/Đã xong hết\./)).toBe(true)
  expect(seen.asked).toHaveLength(0)
})

test('without an answer of the model the card shows the first sentence and the question, and does not ask again', { options: ONE_MINUTE }, async ($, on) => {
  const { clock, seen, shows } = await idle($, on, LONG)
  seen.reply = { isAnswered: false, reason: 'api-error', status: 429 }
  await clock.advance(1.5 * MIN)
  expect(await shows(/Fixed the search\./)).toBe(true)
  await clock.advance(MIN)
  expect(seen.asked).toHaveLength(1)
})

test('with the summary switched off no model is asked', { options: { ...ONE_MINUTE, isReturnSummaryOn: false } }, async ($, on) => {
  const { clock, seen, shows } = await idle($, on, LONG)
  await clock.advance(1.5 * MIN)
  expect(await shows(/Fixed the search\./)).toBe(true)
  expect(seen.asked).toHaveLength(0)
})

test('the marks of code in an answer are not shown in the card', () => {
  const rows = returnLines({ did: 'Đã sửa `api`', need: '', changed: '' }, 60_000, 60)
  expect(rows[1]?.map(s => s.text).join('').trim()).toBe('Đã làm    Đã sửa api')
})
