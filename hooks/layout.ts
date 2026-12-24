export const MAX_SCENE_COLUMNS = 96
export const MIN_SCENE_COLUMNS = 16
export const MAX_SCENE_ROWS = 16
export const MIN_SCENE_ROWS = 8
/** Rows the pane keeps for everything but the scene. */
export const INFO_ROWS = 15
/** Rows assumed when the pane does not report its height. */
export const DEFAULT_BODY_ROWS = 40
/** Rows around the list that are always drawn: the header line and the bar under it, a blank row on each side of the two, the automation level with a blank row above it, and the bottom margin. */
export const CHROME_ROWS = 7
/** The list's rows below which the quota, the advice at the top and the return card are left out. */
export const MIN_LIST_ROWS = 4

export type SceneLayout = { columns: number; rows: number; firstRow: number }

/**
 * The scene's size for a pane, or undefined when the pane is too small and shows the text layout.
 * A short pane crops the top rows of the scene (`firstRow`): the citadel and the path stay.
 */
export function sceneLayout(innerColumns: number, bodyRows: number): SceneLayout | undefined {
  const rows = Math.min(MAX_SCENE_ROWS, bodyRows - INFO_ROWS)
  if (innerColumns < MIN_SCENE_COLUMNS || rows < MIN_SCENE_ROWS) return undefined

  return { columns: Math.min(MAX_SCENE_COLUMNS, innerColumns), rows, firstRow: MAX_SCENE_ROWS - rows }
}

/** Windows lit for `done` of `total` tasks: all of them only once every task is done, none for an empty list. */
export function litWindows(done: number, total: number, windows: number): number {
  if (total <= 0) return 0
  if (done >= total) return windows

  return Math.floor((windows * Math.max(0, done)) / total)
}

/** Blank rows above a section's title when the pane has rows to spare, and when it has not. */
const ROOMY_GAP = 2
const TIGHT_GAP = 1
/** A list longer than this scrolls before the parts around it give up their rows. */
const LIST_ROWS_KEPT = 6
/** The same for the board and the opening screen, whose tasks take two rows each. */
export const BOARD_ROWS_KEPT = 14

/** The rows of each titled part, its title not counted; a part of 0 rows is not drawn. The first three are the other sessions, one block under the list. */
export type PartRows = { waiting: number; busy: number; finished: number; watches: number; repos: number }
export type RowShares = PartRows & { gap: number; tasks: number }

/** The rows all parts take: each its title and rows, one blank row between two session groups, `gap` above them and above each other part. */
function heightOf({ waiting, busy, finished, watches, repos, gap }: PartRows & { gap: number }): number {
  const groups = [waiting, busy, finished].filter(rows => rows > 0)
  const below = [watches, repos].filter(rows => rows > 0)
  const titled = [...groups, ...below].reduce((sum, rows) => sum + rows + 1, 0)

  return titled + Math.max(0, groups.length - 1) + (groups.length > 0 ? gap : 0) + below.length * gap
}

/** `count - 1`, `count - 2`, … 0. */
const below = (count: number): number[] => Array.from({ length: count }, (_, i) => count - 1 - i)

/**
 * Who gets the `room` rows left by the scene, the header and the quota, which has its rows whatever else there is. The list keeps its first `kept` rows: when it lacks them the gaps close,
 * then the finished sessions go, the repositories lose rows from the bottom, and the watches, the busy sessions and
 * those that wait for the user go last. The list gets every row left over.
 */
export function shareRows(room: number, wanted: PartRows & { tasks: number }, kept = LIST_ROWS_KEPT): RowShares {
  const { tasks, ...parts } = wanted
  const need = Math.max(1, Math.min(tasks, kept))
  const tight = { ...parts, gap: TIGHT_GAP }
  const bare = { ...tight, finished: 0, repos: 0 }
  const none = { ...bare, watches: 0, busy: 0, waiting: 0 }
  const tries = [
    { ...parts, gap: ROOMY_GAP },
    tight,
    { ...tight, finished: 0 },
    ...below(parts.repos).map(repos => ({ ...bare, repos })),
    { ...bare, watches: 0 },
    { ...bare, watches: 0, busy: 0 },
  ]
  const fitting = tries.find(t => room - heightOf(t) >= need) ?? none

  return { ...fitting, tasks: Math.max(1, room - heightOf(fitting)) }
}

/** The most rows the night shift takes, and what it keeps of them in a low pane: its title and its buttons. */
export const MAX_NIGHT_ROWS = 8
const KEPT_NIGHT_ROWS = 2

/** The rows the night shift may use out of `room`, the blank row above it not counted: the list keeps its shortest form, and in a low pane one row, so that a shift can always be seen and stopped. */
export function nightRoom(room: number): number {
  const spare = room - 1
  const roomy = Math.min(MAX_NIGHT_ROWS, spare - MIN_LIST_ROWS)

  return Math.max(0, roomy, Math.min(KEPT_NIGHT_ROWS, spare - 1))
}

/** What one alert takes with the blank row above it: kept free before the advice and the night shift take theirs. */
export const ALERT_ROWS = 2

/** The most alert rows above the list out of `room`, the blank row above them not counted: the list keeps its shortest form, and in a low pane one row, so that the first alert is always seen. */
export function alertRoom(room: number): number {
  const spare = room - 1

  return Math.max(0, spare - MIN_LIST_ROWS, Math.min(1, spare - 1))
}
