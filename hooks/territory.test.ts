import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { SessionRow } from '../types'
import { parseRecord, progressRecord } from './share'
import { alarmLine, clashNote, clashesOn, FILES_MAX, noteFile, parseFiles, sharedClashes } from './territory'

const NOW = 1_700_000_000_000
const MINUTE = 60_000
const FILE = '/work/shop-api/src/order.service.ts'

const row = (files: SessionRow['files'], name = 'billing-fix', sessionId = 'other'): SessionRow => ({
  sessionId, name, status: 'busy', state: 'busy', statusSince: 0, startedAt: 0, hasProgress: true, done: 0, total: 0, current: '', account: '', waitKind: '', waitSince: 0, waitFor: '', files,
})

test('a session keeps its latest files, one entry each, with how often it edited them', async () => {
  let edits = noteFile([], '/a', NOW).edits
  const again = noteFile(edits, '/a', NOW + 1)
  expect(again.isNew).toBe(false)
  expect(again.edits).toEqual([{ path: '/a', at: NOW + 1, count: 2 }])
  edits = again.edits
  for (let i = 0; i < FILES_MAX; i += 1) edits = noteFile(edits, `/f${i}`, NOW + 2 + i).edits
  expect(edits).toHaveLength(FILES_MAX)
  expect(edits.some(e => e.path === '/a')).toBe(false)
})

test('a record carries the files and a bad one is left out alone', async () => {
  const record = progressRecord('s', [], NOW, undefined, [{ path: FILE, at: NOW }])
  expect(parseRecord(JSON.stringify(record))?.files).toEqual([{ path: FILE, at: NOW }])
  const mixed = [{ path: 'relative', at: 1 }, { path: '/ok\n.ts', at: NOW }, { path: '/x', at: 'no' }, null, { path: `/${'y'.repeat(999)}`, at: 1 }]
  expect(parseFiles(mixed)).toEqual([{ path: '/ok.ts', at: NOW }])
  expect(parseRecord(JSON.stringify({ ...record, files: 'nope' }))?.sessionId).toBe('s')
  expect(progressRecord('s', [], NOW).files).toBeUndefined()
  expect(parseFiles(Array.from({ length: 99 }, (_, i) => ({ path: `/${i}`, at: i })))).toHaveLength(FILES_MAX)
})

test('a clash lasts an hour', async () => {
  const rows = [row([{ path: FILE, at: NOW - 59 * MINUTE }])]
  expect(clashesOn(FILE, rows, NOW)).toHaveLength(1)
  expect(clashesOn(FILE, rows, NOW + 2 * MINUTE)).toHaveLength(0)
  expect(sharedClashes([{ path: FILE, at: NOW - 61 * MINUTE, count: 1 }], rows, NOW)).toHaveLength(0)
  expect(sharedClashes([{ path: FILE, at: NOW, count: 1 }], rows, NOW)).toHaveLength(1)
})

test('the alarm row names the session, the file and the age, and counts the rest', async () => {
  const one = { path: FILE, sessionId: 'a', name: 'billing-fix', at: NOW - 3 * MINUTE }
  expect(alarmLine([one], NOW, 80)?.text).toBe('⚠ billing-fix cũng vừa sửa order.service.ts (3m trước)')
  expect(alarmLine([one, { ...one, sessionId: 'b' }], NOW, 80)?.text).toContain('+1')
  expect(alarmLine([], NOW, 80)).toBeUndefined()
  expect(alarmLine([one], NOW, 26)?.text.length).toBeLessThanOrEqual(26)
  expect(clashNote(one, NOW)).toContain('"billing-fix"')
  expect(clashNote(one, NOW)).toContain('3m ago')
})

type World = { writes: Array<{ path: string; files: unknown }> }

/** The engine beneath the mod: one other session that edited FILE three minutes ago, and every record this one writes. */
function world(on: On, otherAt = NOW - 3 * MINUTE): World {
  const seen: World = { writes: [] }
  const files = new Map([
    ['/home/me/.claude/sessions/1.json', JSON.stringify({ sessionId: 'other', pid: 1, name: 'billing-fix', nameSource: 'user', kind: 'interactive', status: 'busy' })],
    ['/home/me/.claude/task-progress/other.json', JSON.stringify(progressRecord('other', [], NOW, undefined, [{ path: FILE, at: otherAt }]))],
  ])
  on('env.get', (_$, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.id', () => ({ value: 'self' }))
  on('session.end', () => ({ sessionId: 'self' }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('command.register', () => ({ value: { isRegistered: true } }) as never)
  on('tool.register', () => ({ value: { isRegistered: true } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '/work/shop-api\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('fs.write', (_$, e) => {
    if (e.path.endsWith('/self.json')) seen.writes.push({ path: e.path, files: JSON.parse(e.text).files })

    return { value: undefined }
  })
  on('fs.read', (_$, e) => {
    const text = files.get(e.path)
    if (text === undefined) throw new Error('ENOENT')

    return { value: text }
  })
  on('fs.list', (_$, e) => {
    const dir = `${e.path.replace(/\/$/, '')}/`

    return { value: [...files.keys()].filter(p => p.startsWith(dir)).map(p => ({ name: p.slice(dir.length), kind: 'file' as const, size: 0, mtimeMs: NOW, isLink: false })) }
  })
  on('tool.call', { tool: 'Edit' }, () => ({ result: {} }) as never)
  on('tool.call', { tool: 'Read' }, () => ({ result: {} }) as never)

  return seen
}

const boot = ($: Engine) => $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
const call = async ($: Engine, tool: string, path = FILE, agentId?: string) =>
  (await $.tool.call({ tool, file_path: path, ...(agentId === undefined ? {} : { agentId }) } as never)) as { context?: readonly string[] }
const notes = (ran: { context?: readonly string[] }): string[] => (ran.context ?? []).filter(c => c.includes('billing-fix'))
const mountPane = ($: Engine, bodyColumns = 80, bodyRows = 45) =>
  $.ui.mount({ plugin: 'task-progress', surface: 'terminal', component: 'Pane', props: { title: 'Task progress', isFocused: true, placement: 'dock', bodyColumns, scroll: { bodyRows } } as never, requestId: 'task-progress' })

test('a read of a file another session edited tells the model once', async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on)
  await boot($)
  expect(notes(await call($, 'Read'))).toHaveLength(1)
  expect(notes(await call($, 'Read'))).toHaveLength(0)
  expect(notes(await call($, 'Edit'))).toHaveLength(0)
})

test('an edit is told with its result, and an old edit of the other is not', async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on)
  await boot($)
  expect(notes(await call($, 'Edit'))).toHaveLength(1)
})

test('an edit an hour after the other session is no clash', async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, NOW - 61 * MINUTE)
  await boot($)
  expect(notes(await call($, 'Edit'))).toHaveLength(0)
})

test('the first edit of a file publishes at once, the next ones at most every few seconds', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  await boot($)
  const before = seen.writes.length
  await call($, 'Edit', '/work/shop-api/a.ts')
  expect(seen.writes.length).toBe(before + 1)
  await call($, 'Edit', '/work/shop-api/a.ts')
  expect(seen.writes.length).toBe(before + 1)
  await call($, 'Edit', '/work/shop-api/b.ts', 'agent-1')
  expect(seen.writes.length).toBe(before + 2)
  await call($, 'Edit', '/work/shop-api/b.ts')
  await clock.advance(10_000)
  await clock.settle()
  expect(seen.writes.length).toBe(before + 3)
  expect((seen.writes.at(-1)?.files as unknown[]).length).toBe(2)
})

test('the pane warns in Việc and draws the land tab once a file was edited', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  world(on)
  await boot($)
  const empty = await mountPane($)
  expect(await empty.find({ type: 'Text', text: /^Đất$/ })).toBeUndefined()
  await empty.unmount()
  await call($, 'Edit')
  await clock.settle()
  const ui = await mountPane($)
  expect(await ui.find({ type: 'Text', text: /⚠ billing-fix cũng vừa sửa order\.service\.ts/ })).toBeDefined()
  await ui.press({ key: 'tab-land' })
  await clock.settle()
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: /shop-api/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /1 tệp/ })).toBeDefined()
  await ui.unmount()
})

test('the next conversation starts without the edits of the last, and its model is warned anew', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = world(on)
  await boot($)
  expect(notes(await call($, 'Edit'))).toHaveLength(1)
  await $.session.end({ reason: 'clear', sessionId: 'self' } as never)
  await boot($)
  await clock.settle()
  expect(seen.writes.at(-1)?.files ?? []).toEqual([])
  expect(notes(await call($, 'Read'))).toHaveLength(1)
})

test('the alarm is seen at every height that has room for a list at all', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  world(on)
  await boot($)
  await call($, 'Edit')
  await $.command.run({ command: 'task-progress-night', args: 'add some work', origin: { kind: 'composer' } } as never)
  await clock.settle()
  const missing: number[] = []
  for (let rows = 16; rows <= 44; rows += 2) {
    const ui = await mountPane($, 60, rows)
    if ((await ui.find({ type: 'Text', text: /⚠ billing-fix/ })) === undefined) missing.push(rows)
    await ui.unmount()
  }
  expect(missing).toEqual([])
})
