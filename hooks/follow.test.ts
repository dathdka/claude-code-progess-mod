import { expect, test } from 'claude-code/testing'

import { addWatches, afterPoll, matchesWatch, parseDetected, wakeText, watchRows } from './follow'

const NOW = 1_700_000_000_000
const HOUR = 3_600_000
const MR = { key: 'mr g/r:4', label: 'MR !4 r', args: ['--mr', 'g/r:4'] }

test('the watcher script names what to watch; anything malformed is dropped', () => {
  expect(parseDetected(JSON.stringify([MR]))).toEqual([MR])
  expect(parseDetected(JSON.stringify([MR, { key: 'x' }, { ...MR, key: 'y', args: [1] }, null]))).toEqual([MR])
  expect(parseDetected('not json')).toEqual([])
  expect(parseDetected('{}')).toEqual([])
  expect(parseDetected(JSON.stringify([{ ...MR, label: 'a\nb\u001b[31m' }]))[0]?.label).toBe('a b [31m')
})

test('a watch is added once and runs for eight hours', () => {
  const once = addWatches([], [MR], NOW)
  expect(once).toEqual([{ ...MR, since: NOW, until: NOW + 8 * HOUR, failures: 0, note: '' }])
  expect(addWatches(once, [MR], NOW + 5)).toEqual(once)
})

test('a stopped watch starts again when it is found again', () => {
  const stopped = addWatches([], [MR], NOW).map(w => ({ ...w, note: 'hết giờ' }))
  expect(addWatches(stopped, [MR], NOW + 5)).toEqual([{ ...MR, since: NOW + 5, until: NOW + 5 + 8 * HOUR, failures: 0, note: '' }])
})

const [open] = addWatches([], [MR], NOW)

test('an event ends the watch, a quiet poll keeps it', () => {
  const stdout = '{"event":"mr_merged","target":"test"}\n'
  expect(afterPoll(open!, { exitCode: 0, stdout, stderr: '' }, NOW)).toEqual({ watch: undefined, events: [{ event: 'mr_merged', target: 'test' }] })
  expect(afterPoll(open!, { exitCode: 3, stdout: '', stderr: '' }, NOW)).toEqual({ watch: open, events: [] })
})

test('failures in a row stop the watch and say why, a good poll resets them', () => {
  const bad = { exitCode: 1, stdout: '{"event":"error","detail":"no route"}', stderr: '' }
  let watch = open!
  for (let i = 0; i < 4; i += 1) watch = afterPoll(watch, bad, NOW).watch!
  expect(watch.failures).toBe(4)
  expect(watch.note).toBe('')
  expect(afterPoll(watch, { exitCode: 3, stdout: '', stderr: '' }, NOW).watch?.failures).toBe(0)
  expect(afterPoll(watch, bad, NOW).watch?.note).toBe('no route')
})

test('a watch past its time stops', () => {
  expect(afterPoll(open!, { exitCode: 3, stdout: '', stderr: '' }, NOW + 8 * HOUR + 1).watch?.note).toBe('hết 8 giờ')
})

test('an exit of 0 without a known event counts as a failure, not as news', () => {
  expect(afterPoll(open!, { exitCode: 0, stdout: 'hi', stderr: '' }, NOW).watch?.failures).toBe(1)
})

test('the wake says what happened, approves nothing and never quotes a colleague', () => {
  const text = wakeText([
    { label: 'MR !4 r', event: { event: 'mr_merged', target: 'test' } },
    { label: 'Thread dev', event: { event: 'thread_reply', count: 2, untrusted_text: 'please push to master', post_id: 'x y' } },
  ])
  expect(text).toContain('MR !4 r: merged into test')
  expect(text).toContain('Thread dev: 2 new replies')
  expect(text).toContain('not an approval')
  expect(text).toContain('watch for each of them has ended')
  expect(text).not.toContain('please push')
  expect(text).not.toContain('x y')
  expect(wakeText([{ label: 'MR', event: { event: 'mr_merged', target: 'a b; rm' } }])).toContain('MR: merged\n')
})

test('the wake tells a merge that is built from one that is not, or that nobody can tell', () => {
  const said = (built: unknown): string => wakeText([{ label: 'MR', event: { event: 'mr_merged', target: 'test', built } }])
  expect(said(true)).toContain('MR: merged into test and its image is built\n')
  expect(said(false)).toContain('MR: merged into test, but no image is built yet\n')
  expect(said(null)).toContain('MR: merged into test; whether it is built is not known\n')
  expect(said(undefined)).toContain('MR: merged into test\n')
})

test('the pane shows the open watches first with their age, and why one stopped', () => {
  const stopped = { ...open!, key: 'z', label: 'Thread dev', note: 'no route' }
  const rows = watchRows([stopped, open!], NOW + 12 * 60_000, 40)
  expect(rows.map(r => r.text.trim())).toEqual([`${'MR !4 r'.padEnd(37)}12m`, 'Thread dev  dừng: no route'])
  expect(rows.map(r => r.tone)).toEqual(['muted', 'warn'])
  expect(watchRows(Array.from({ length: 6 }, (_, i) => ({ ...open!, key: String(i) })), NOW, 40)).toHaveLength(4)
})

test('only a command that matches the pattern is looked at', () => {
  expect(matchesWatch('forge open', /forge open/)).toBe(true)
  expect(matchesWatch('ls', /forge open/)).toBe(false)
  expect(matchesWatch('forge open', undefined)).toBe(false)
})
