import { expect, test } from 'claude-code/testing'

import { EMPTY_ACTIVITY, STALE_RUNNING_MS, agentCount, agentsText, begin, end, touchedDirectory } from './activity'

const T0 = 1_700_000_000_000
const SECOND = 1000

test('subagents are counted by distinct id', () => {
  let state = begin(EMPTY_ACTIVITY, { id: '1', agentId: 'ag1' }, T0)
  state = begin(state, { id: '2', agentId: 'ag1' }, T0)
  state = begin(state, { id: '3', agentId: 'ag2' }, T0)
  expect(agentCount(state, T0)).toBe(2)
  expect(agentsText(state, T0)).toBe('2 agent')
  expect(agentsText(EMPTY_ACTIVITY, T0)).toBe('')
})

test('ending a call that is not running changes nothing', () => {
  const state = begin(EMPTY_ACTIVITY, { id: '1', agentId: 'ag1' }, T0)
  expect(end(state, 'nope', T0 + SECOND)).toBe(state)
})

test('a subagent stays counted for 15 seconds after its last call, or while one of its calls runs', () => {
  const running = begin(EMPTY_ACTIVITY, { id: '1', agentId: 'ag1' }, T0)
  const finished = end(running, '1', T0 + SECOND)
  expect(agentCount(finished, T0 + 16 * SECOND)).toBe(1)
  expect(agentCount(finished, T0 + 17 * SECOND)).toBe(0)
  expect(agentCount(running, T0 + 600 * SECOND)).toBe(1)
})

test('a call that has been "running" for over ten minutes is a leftover and is ignored', () => {
  expect(agentCount(begin(EMPTY_ACTIVITY, { id: '1', agentId: 'ag1' }, T0), T0 + STALE_RUNNING_MS + 1)).toBe(0)
})

test('only Edit, Write, NotebookEdit and MultiEdit on an absolute path touch a directory', () => {
  expect(touchedDirectory('Edit', { file_path: '/work/svc/src/a.ts' })).toBe('/work/svc/src')
  expect(touchedDirectory('Write', { file_path: '/work/svc/my file.ts' })).toBe('/work/svc')
  expect(touchedDirectory('NotebookEdit', { notebook_path: '/work/n/a.ipynb' })).toBe('/work/n')
  expect(touchedDirectory('MultiEdit', { file_path: '/a.ts' })).toBe('/')
  expect(touchedDirectory('Read', { file_path: '/work/svc/a.ts' })).toBeUndefined()
  expect(touchedDirectory('Bash', { command: 'sed -i x /work/a.ts' })).toBeUndefined()
  expect(touchedDirectory('Edit', { file_path: 'src/a.ts' })).toBeUndefined()
  expect(touchedDirectory('Edit', { file_path: '/work/\u0000/a.ts' })).toBeUndefined()
  expect(touchedDirectory('Edit', { file_path: '/work/\nx/a.ts' })).toBeUndefined()
  expect(touchedDirectory('Edit', {})).toBeUndefined()
  expect(touchedDirectory('Edit', { file_path: 42 })).toBeUndefined()
})
