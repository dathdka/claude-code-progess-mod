import { expect, test } from 'claude-code/testing'

import { litWindows, sceneLayout, shareRows } from './layout'

test('a roomy pane gets the full 96x16 scene, wider panes still 96', () => {
  expect(sceneLayout(96, 40)).toEqual({ columns: 96, rows: 16, firstRow: 0 })
  expect(sceneLayout(140, 31)).toEqual({ columns: 96, rows: 16, firstRow: 0 })
})

test('a narrow pane keeps the width it has, down to 16 columns', () => {
  expect(sceneLayout(69, 35)).toEqual({ columns: 69, rows: 16, firstRow: 0 })
  expect(sceneLayout(40, 35)).toEqual({ columns: 40, rows: 16, firstRow: 0 })
  expect(sceneLayout(16, 35)).toEqual({ columns: 16, rows: 16, firstRow: 0 })
  expect(sceneLayout(15, 35)).toBeUndefined()
  expect(sceneLayout(0, 35)).toBeUndefined()
})

test('a short pane crops the top rows and keeps the info zone at 15 rows', () => {
  expect(sceneLayout(96, 30)).toEqual({ columns: 96, rows: 15, firstRow: 1 })
  expect(sceneLayout(96, 24)).toEqual({ columns: 96, rows: 9, firstRow: 7 })
  expect(sceneLayout(96, 23)).toEqual({ columns: 96, rows: 8, firstRow: 8 })
  expect(sceneLayout(96, 22)).toBeUndefined()
  expect(sceneLayout(96, 0)).toBeUndefined()
})

test('no windows are lit for an empty list or no progress', () => {
  expect(litWindows(0, 0, 16)).toBe(0)
  expect(litWindows(0, 5, 16)).toBe(0)
})

test('windows light in proportion and all of them only once every task is done', () => {
  expect(litWindows(1, 2, 16)).toBe(8)
  expect(litWindows(1, 3, 16)).toBe(5)
  expect(litWindows(99, 100, 16)).toBe(15)
  expect(litWindows(2, 2, 16)).toBe(16)
  expect(litWindows(1, 1, 16)).toBe(16)
})

test('lit windows never go down as tasks finish', () => {
  for (const total of [1, 2, 3, 7, 16, 40, 200]) {
    let last = 0
    for (let done = 0; done <= total; done += 1) {
      const lit = litWindows(done, total, 16)
      expect(lit >= last).toBe(true)
      expect(lit <= 16).toBe(true)
      expect(lit === 16).toBe(done === total)
      last = lit
    }
  }
})

const WANT = { tasks: 8, sessions: 2, repos: 1, quota: 2 }

test('a roomy pane gives every section its rows with two blank rows above each, and the list the rest', () => {
  expect(shareRows(30, WANT)).toEqual({ gap: 2, sessions: 2, repos: 1, quota: 2, tasks: 16 })
})

test('a tighter pane closes the gaps, then drops the quota, the repositories and the sessions, before it hides a task', () => {
  expect(shareRows(21, WANT)).toEqual({ gap: 1, sessions: 2, repos: 1, quota: 2, tasks: 10 })
  expect(shareRows(18, WANT)).toEqual({ gap: 1, sessions: 2, repos: 1, quota: 1, tasks: 8 })
  expect(shareRows(16, WANT)).toEqual({ gap: 1, sessions: 2, repos: 1, quota: 0, tasks: 9 })
  expect(shareRows(14, WANT)).toEqual({ gap: 1, sessions: 2, repos: 0, quota: 0, tasks: 10 })
  expect(shareRows(11, WANT)).toEqual({ gap: 1, sessions: 0, repos: 0, quota: 0, tasks: 11 })
  expect(shareRows(0, WANT)).toEqual({ gap: 1, sessions: 0, repos: 0, quota: 0, tasks: 1 })
})

test('a long list keeps ten rows, not the whole pane, and the parts never exceed the room', () => {
  expect(shareRows(24, { ...WANT, tasks: 40 })).toEqual({ gap: 2, sessions: 2, repos: 1, quota: 2, tasks: 10 })
  for (let room = 1; room < 40; room += 1) {
    const got = shareRows(room, WANT)
    const sections = [got.sessions, got.repos, got.quota].reduce((sum, rows) => sum + (rows > 0 ? rows + 1 + got.gap : 0), 0)
    expect(sections + got.tasks).toBe(room)
  }
})
