export const MAX_SCENE_COLUMNS = 96
export const MIN_SCENE_COLUMNS = 16
export const MAX_SCENE_ROWS = 16
export const MIN_SCENE_ROWS = 8
/** Rows the pane keeps for everything but the scene. */
export const INFO_ROWS = 15
/** Rows assumed when the pane does not report its height. */
export const DEFAULT_BODY_ROWS = 40
/** Rows around the list that are always drawn: the bar, the header line, a blank row on each side of it, and the bottom margin. */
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

/** The reply part's height: a blank row, the field (three rows, or one when compact) and the quick replies (with a blank row above when full). */
export const REPLY_ROWS = { full: 6, compact: 3, none: 0 } as const
export type ReplySize = keyof typeof REPLY_ROWS
/** A list longer than this scrolls before the parts below it give up their rows. */
const LIST_ROWS_KEPT = 10

export type RowShares = { reply: ReplySize; sessions: number; strip: number; tasks: number }

/** A block of `rows` rows and the blank row above it. */
const blockRows = (rows: number): number => (rows === 0 ? 0 : rows + 1)

/**
 * Who gets the `room` rows below the header. The list comes first: when it lacks rows the reply part turns compact, then the
 * strip loses lines from the bottom, then the sessions go, then the reply part. The list gets every row left over.
 */
export function shareRows(room: number, wanted: { tasks: number; sessions: number; strip: number }): RowShares {
  const need = Math.max(1, Math.min(wanted.tasks, LIST_ROWS_KEPT))
  const strips = Array.from({ length: wanted.strip + 1 }, (_, dropped) => wanted.strip - dropped)
  const tries: Array<Omit<RowShares, 'tasks'>> = [
    { reply: 'full', sessions: wanted.sessions, strip: wanted.strip },
    ...strips.map(strip => ({ reply: 'compact' as const, sessions: wanted.sessions, strip })),
    { reply: 'compact', sessions: 0, strip: 0 },
  ]
  const left = (t: Omit<RowShares, 'tasks'>): number => room - REPLY_ROWS[t.reply] - blockRows(t.sessions) - blockRows(t.strip)
  const fitting = tries.find(t => left(t) >= need) ?? { reply: 'none' as const, sessions: 0, strip: 0 }

  return { ...fitting, tasks: Math.max(1, left(fitting)) }
}
