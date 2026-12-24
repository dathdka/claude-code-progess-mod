import { expect, test } from 'claude-code/testing'

import { BOARD_ROWS_KEPT, alertRoom, litWindows, nightRoom, sceneLayout, shareRows } from './layout'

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

const WANT = { tasks: 8, waiting: 4, busy: 2, finished: 1, watches: 0, repos: 1 }
const ALL = { waiting: 4, busy: 2, finished: 1, watches: 0, repos: 1 }

test('a roomy pane gives every part its rows and wider gaps, and the list the rest', () => {
  expect(shareRows(28, WANT)).toEqual({ gap: 2, ...ALL, tasks: 10 })
})

test('a tighter pane closes the gaps, then drops the finished sessions, the repositories, the busy sessions, and those that wait last', () => {
  expect(shareRows(23, WANT)).toEqual({ gap: 1, ...ALL, tasks: 7 })
  expect(shareRows(21, WANT)).toEqual({ gap: 1, ...ALL, finished: 0, tasks: 8 })
  expect(shareRows(18, WANT)).toEqual({ gap: 1, ...ALL, finished: 0, repos: 0, tasks: 8 })
  expect(shareRows(15, WANT)).toEqual({ gap: 1, waiting: 4, busy: 0, finished: 0, watches: 0, repos: 0, tasks: 9 })
  expect(shareRows(11, WANT)).toEqual({ gap: 1, waiting: 0, busy: 0, finished: 0, watches: 0, repos: 0, tasks: 11 })
  expect(shareRows(0, WANT).tasks).toBe(1)
})

test('a long list keeps six rows, not the whole pane, and the parts never exceed the room', () => {
  expect(shareRows(24, { ...WANT, tasks: 40 })).toEqual({ gap: 2, ...ALL, tasks: 6 })
  for (let room = 1; room < 45; room += 1) {
    const got = shareRows(room, WANT)
    const groups = [got.waiting, got.busy, got.finished].filter(rows => rows > 0)
    const top = groups.reduce((sum, rows) => sum + rows + 1, 0) + Math.max(0, groups.length - 1) + (groups.length > 0 ? got.gap : 0)
    const below = [got.watches, got.repos].reduce((sum, rows) => sum + (rows > 0 ? rows + 1 + got.gap : 0), 0)
    expect(top + below + got.tasks).toBe(room)
  }
})

test('what is under watch outlives the repositories and goes before the busy sessions', () => {
  const want = { ...WANT, watches: 2 }
  expect(shareRows(22, want)).toEqual({ gap: 1, ...ALL, watches: 2, finished: 0, repos: 0, tasks: 8 })
  expect(shareRows(18, want)).toEqual({ gap: 1, ...ALL, watches: 0, finished: 0, repos: 0, tasks: 8 })
})

test('the board keeps more rows than a list before the parts around it stay', () => {
  const wanted = { waiting: 0, busy: 1, finished: 2, watches: 0, repos: 0, tasks: 30 }
  expect(shareRows(19, wanted).finished).toBe(2)
  const board = shareRows(19, wanted, BOARD_ROWS_KEPT)
  expect([board.tasks >= BOARD_ROWS_KEPT, board.finished]).toEqual([true, 0])
})

test('the night shift leaves the list its shortest form, and in a low pane keeps its title and buttons', () => {
  expect([20, 13, 9, 7, 6, 4, 3, 2, 1, 0, -3].map(nightRoom)).toEqual([8, 8, 4, 2, 2, 2, 1, 0, 0, 0, 0])
  // with the blank row above it and one row of the list it never needs more than there is
  for (let room = 0; room < 40; room += 1) expect(nightRoom(room) === 0 || nightRoom(room) + 2 <= room).toBe(true)
})

test('the first alert is seen in a low pane too, and the list never goes without a row', () => {
  expect([20, 9, 7, 5, 3, 2, 1, 0, -3].map(alertRoom).map(n => Math.min(n, 4))).toEqual([4, 4, 2, 1, 1, 0, 0, 0, 0])
  for (let room = 0; room < 40; room += 1) expect(alertRoom(room) === 0 || alertRoom(room) + 2 <= room).toBe(true)
})
