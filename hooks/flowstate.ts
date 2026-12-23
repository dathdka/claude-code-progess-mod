import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderSurface } from 'claude-code'

import type { Board, FlowTask, Found, Repo } from '../types'
import type { Account } from './accounts'
import { nextOpen, parseBoard, taskName } from './flow'
import type { FlowAct } from './flow'
import { showView } from './planstate'
import { readOwnEntry } from './sync'
import { fillBox } from './tell'
import { logOnce } from './watch'

/** How often a session asks the script for the board; the script decides when its sources are read again. */
export const BOARD_MS = 120_000
/** One read of every source at most; the last board shows meanwhile. */
const BOARD_TIMEOUT_MS = 180_000
const MARK_TIMEOUT_MS = 10_000
/** Before each scroll to the rows a press opened: the second is for a terminal that was slow to draw them. */
const REVEAL_WAITS_MS: readonly number[] = [100, 200]
const NO_BOARD: Board = { at: 0, problem: '', tasks: [], todo: 0, done: 0, newsSince: '', news: [], built: [] }
/** Kept with the transcript: a resumed session knows which name was the mod's and which is the user's. */
const GIVEN_NAME = { plugin: 'task-progress', key: 'givenName' } as const

const boardAtom = atom({ plugin: 'task-progress', key: 'board' } as const, null as Board | null)
const openTask = atom({ plugin: 'task-progress', key: 'openTask' } as const, '')
const givenName = atom(GIVEN_NAME, '')
const repos = atom({ plugin: 'task-progress', key: 'repos' } as const, [] as Repo[])

let command = ''
let isReading = false

export function configureFlow(options: Readonly<Record<string, unknown>>): void {
  command = typeof options.flowCommand === 'string' ? options.flowCommand.trim() : ''
  isReading = false
}

/** Whether a board script is set: without one there is no board tab, no opening screen and no naming. */
export const hasFlow = (): boolean => command !== ''

/** Runs the board script and stores what it prints; what cannot be read leaves the last board with the reason beside it. */
async function runBoard($: EngineInterface, args: readonly string[], timeoutMs: number, stdin?: string): Promise<boolean> {
  const path = command.startsWith('~/') ? `${(await $.env.get('HOME')) ?? ''}${command.slice(1)}` : command
  const ran = await $.process
    .run([path, ...args], { timeoutMs, ...(stdin === undefined ? {} : { stdin }) })
    .catch((error: unknown) => ({ exitCode: 1, stdout: '', stderr: String(error), isStdoutTruncated: false }))
  const board = ran.exitCode === 0 && !ran.isStdoutTruncated ? parseBoard(ran.stdout) : undefined
  if (board !== undefined) {
    await update($, boardAtom, () => board)

    return true
  }
  const reason = ran.stderr.trim().split('\n').at(-1) ?? ''
  await logOnce($, 'could not read the board', new Error(reason))
  await update($, boardAtom, last => ({ ...(last ?? NO_BOARD), problem: `Chưa cập nhật được bảng việc: ${reason === '' ? 'script không trả về bảng' : reason}` }))

  return false
}

/** One read of the board; a read still running is not doubled. */
export async function refreshBoard($: EngineInterface): Promise<void> {
  if (!hasFlow() || isReading) return
  isReading = true
  try {
    // a read of every source takes many seconds: the last board shows until it is done
    if ((await read($, boardAtom)) === null) await runBoard($, ['--cached'], MARK_TIMEOUT_MS)
    await runBoard($, [], BOARD_TIMEOUT_MS)
  } catch (error) {
    await logOnce($, 'could not refresh the board', error)
  } finally {
    isReading = false
  }
}

/** Threads that went under watch are handed to the script, which tells their replies in every later session's news. */
export async function keepThreads($: EngineInterface, found: readonly Found[]): Promise<void> {
  if (!hasFlow()) return
  try {
    await runBoard($, ['--watch'], MARK_TIMEOUT_MS, JSON.stringify(found.map(({ key, label, args }) => ({ key, label, args }))))
  } catch (error) {
    await logOnce($, 'could not hand the threads to the board', error)
  }
}

/** Scrolls no more than shows the whole open task: its last row, then its first, which wins when both do not fit. */
async function revealTask($: EngineInterface, site: string, task: FlowTask): Promise<void> {
  const last = { key: `${task.group === 'done' ? 'undo' : 'done'}-${task.key}` }
  try {
    // the rows just opened have their place once they are drawn, a moment after the write; a scroll before that moves nothing and does not say so
    for (const waitMs of REVEAL_WAITS_MS) {
      await $.clock.sleep(waitMs)
      await $.ui.scroll({ in: site, to: last })
      await $.ui.scroll({ in: site, to: { key: `task-${task.key}` } })
    }
  } catch (error) {
    // an older Claude Code scrolls no part of a pane: the task is open either way
    await logOnce($, 'could not scroll to the task', error)
  }
}

/** A press on a task opens it where it stands on the board of the pane `site`; on the open one it closes it. */
export async function pressTask($: EngineInterface, key: string, isOnBoard: boolean, site: string): Promise<void> {
  const board = await read($, boardAtom)
  const open = isOnBoard ? nextOpen(board, await read($, openTask), key) : key
  await update($, openTask, () => open)
  if (!isOnBoard) await showView($, 'flow')
  const task = board?.tasks.find(t => t.key === open)
  // not awaited: it waits for the redraw, and tells its own errors
  if (task !== undefined) void revealTask($, site, task)
}

/** A button of the open task. Nothing here sends a prompt or changes a request: the next step waits in the prompt box for the user. */
export async function pressAct($: EngineInterface, act: FlowAct, key: string, surface: RenderSurface): Promise<void> {
  const task = (await read($, boardAtom))?.tasks.find(t => t.key === key)
  if (task === undefined) return
  if (act === 'fill') return fillBox($, task.prompt)
  if (act === 'copy') {
    const { isCopied } = await $.ui.copy({ text: task.links.join('\n'), surface })
    $.ui.toast(isCopied ? `Đã copy ${task.links.length} link` : 'Không copy được')

    return
  }
  const isMarked = await runBoard($, [act === 'done' ? '--done' : '--undo', key], MARK_TIMEOUT_MS)
  if (!isMarked) $.ui.toast('Chưa ghi được, thử lại sau')
}

/** The title to give the session as its prompt enters; undefined keeps the one it has. */
export async function titleForPrompt($: EngineInterface, accounts: readonly Account[]): Promise<string | undefined> {
  if (!hasFlow()) return undefined
  const edited = [...(await read($, repos))].sort((a, b) => b.touchedAt - a.touchedAt).flatMap(r => (r.status === undefined ? [] : [r.status.branch]))
  if (edited.length === 0) return undefined
  const own = await readOwnEntry($, accounts)
  const name = taskName(await read($, boardAtom), edited, { ...own, last: await read($, givenName) })
  if (name !== undefined) await $.state.set(GIVEN_NAME, name, { lasts: 'transcript' })

  return name
}
