export const MAX_SCENE_COLUMNS = 96
export const MIN_SCENE_COLUMNS = 16
export const MAX_SCENE_ROWS = 16
export const MIN_SCENE_ROWS = 8
/** Rows the pane keeps for everything but the scene. */
export const INFO_ROWS = 15
/** Rows assumed when the pane does not report its height. */
export const DEFAULT_BODY_ROWS = 40
/** Rows around the list that are always drawn: the header line and the bar under it, a blank row on each side of the two, and the bottom margin. */
export const CHROME_ROWS = 5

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
/** A list longer than this scrolls before the sections below it give up their rows. */
const LIST_ROWS_KEPT = 10

/** The rows of each section below the list, its title not counted; a section of 0 rows is not drawn. */
export type SectionRows = { sessions: number; repos: number; quota: number }
export type RowShares = SectionRows & { gap: number; tasks: number }

/** A section of `rows` rows with its title and the blank rows above it. */
const sectionHeight = (rows: number, gap: number): number => (rows === 0 ? 0 : rows + 1 + gap)
/** `count`, `count - 1`, … 0. */
const downFrom = (count: number): number[] => Array.from({ length: count + 1 }, (_, dropped) => count - dropped)

/**
 * Who gets the `room` rows below the header. The list comes first: when it lacks rows the gaps close, then the quota loses rows
 * from the bottom, then the repositories, then the sessions go. The list gets every row left over.
 */
export function shareRows(room: number, wanted: SectionRows & { tasks: number }): RowShares {
  const need = Math.max(1, Math.min(wanted.tasks, LIST_ROWS_KEPT))
  const { sessions, repos, quota } = wanted
  const none = { gap: TIGHT_GAP, sessions: 0, repos: 0, quota: 0 }
  const tries = [
    { gap: ROOMY_GAP, sessions, repos, quota },
    ...downFrom(quota).map(rows => ({ gap: TIGHT_GAP, sessions, repos, quota: rows })),
    ...downFrom(repos).map(rows => ({ gap: TIGHT_GAP, sessions, repos: rows, quota: 0 })),
  ]
  const left = (t: SectionRows & { gap: number }): number => room - [t.sessions, t.repos, t.quota].reduce((sum, rows) => sum + sectionHeight(rows, t.gap), 0)
  const fitting = tries.find(t => left(t) >= need) ?? none

  return { ...fitting, tasks: Math.max(1, left(fitting)) }
}
