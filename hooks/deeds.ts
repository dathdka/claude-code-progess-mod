import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Deed, Item, Knight } from '../types'
import { isOk } from './helpers'
import { applyDeeds } from './knight'
import { changeKnight, readKnight } from './knightstore'
import type { KnightChange } from './knightstore'
import { outOf } from './ledger'
import { QUOTED, verdictOf } from './verdict'
import { logOnce } from './watch'

/** What the user does that makes the knight grow. Deeds wait in memory and leave it only once they are in the file. */
const knightAtom = atom({ plugin: 'task-progress', key: 'knight' } as const, null as Knight | null)
const problemAtom = atom({ plugin: 'task-progress', key: 'knightProblem' } as const, '')
/** The deeds that wait, kept over a reload of the mod, which nothing announces. */
const waitingAtom = atom({ plugin: 'task-progress', key: 'deeds' } as const, [] as Deed[])

export const KNIGHT_UNREADABLE = 'Không đọc được file hiệp sĩ. File được giữ nguyên, công sức mới chờ trong phiên này.'
const EDIT_TOOLS: readonly string[] = ['Edit', 'Write', 'NotebookEdit']
/** More tasks newly done at once than this are an old list that was just read. */
const TASKS_AT_ONCE = 3

/** A word of a shell command, quotes and all, up to a separator. Each character fits one part only, so that a long command is told in one pass. */
const WORD = String.raw`(?:"[^"]*"|'[^']*'|[^\s"';&|])+`
/** Where a command begins: at a line, after a separator, after `then` or `do`, behind variables set for it. */
const START = String.raw`(?:^|[;&|\n({]|\b(?:if|then|else|do|time)\b)[ \t]*(?:[A-Za-z_]\w*=(?:${WORD})?[ \t]+)*`
const GIT_OPTIONS = String.raw`(?:\s+(?:-[Cc]\s+${WORD}|--?(?![Cc]\s)[\w-]+(?:=${WORD})?))*`
const REPO_OPTION = String.raw`(?:\s+(?:-R|--repo)[ \t=]*${WORD})?`
/** Such a call does nothing yet. */
const NO_COMMIT = /\s(?:--help|-h|--dry-run)(?!\S)/
const NO_MERGE = /\s(?:--help|-h|--auto|--auto-merge|--disable-auto)(?!\S)/
const REDIRECTIONS = /\d*>&\d*|&>>?/g
/** What git says of a commit it made, and of one it did not. */
const COMMITTED = /^\[[^\]\n]+ [0-9a-f]{7,40}\]/m
/** The end of git's words on a commit, where `tail` left no more of them. */
const CHANGED = /^ ?\d+ files? changed\b/m
/** What gh and glab say of a merge that did not happen. */
const NOT_MERGED = /^(?:X |GraphQL:|HTTP [45]|error\b|failed\b|could not\b|no (?:open )?(?:pull|merge) requests?\b)|\bnot mergeable\b|\b40[1-9] \w/im
const NOT_COMMITTED = /^(?:nothing (?:added )?to commit|no changes added to commit|error:|fatal:)/m
const COMMIT = new RegExp(String.raw`${START}git${GIT_OPTIONS}\s+commit(?![\w-])`)
const MERGE = new RegExp(String.raw`${START}(?:gh${REPO_OPTION}\s+pr|glab${REPO_OPTION}\s+mr)\s+merge(?![\w-])`)
const HEREDOC = /<<-?[ \t]*['"]?(\w+)/

/** The command without the bodies of its here-documents, which are text. One that is never closed is none, such as a `<<<`. */
function withoutTexts(command: string): string {
  const lines = command.split('\n')
  const lastOf = new Map(lines.map((line, i) => [line.trim(), i]))
  let end = ''

  return lines
    .filter((line, i) => {
      if (end !== '') {
        if (line.trim() === end) end = ''

        return false
      }
      const word = HEREDOC.exec(line)?.[1] ?? ''
      if ((lastOf.get(word) ?? 0) > i) end = word

      return true
    })
    .join('\n')
}

/** The first call of its kind in a shell command: its options, and whether its exit code is lost, as something else ran after it. */
function callOf(command: string, kind: RegExp): { options: string; isFollowed: boolean } | undefined {
  const text = withoutTexts(command).replace(QUOTED, '""').replaceAll('\\\n', ' ').replace(REDIRECTIONS, '')
  const found = kind.exec(text)
  if (found === null) return undefined
  const rest = text.slice(found.index + found[0].length)
  const options = rest.split(/[;&|\n]/, 1)[0] ?? ''

  return { options, isFollowed: /[;&|\n]\s*(?!(?:fi|done)\b)\S/.test(rest.slice(options.length).replaceAll('&&', '')) }
}

/** Whether a shell command that ended well made a commit. Where something else ran after git, its own words tell; a quiet one is believed unless it complains. */
export function isCommit(command: string, output: string): boolean {
  const call = callOf(command, COMMIT)
  if (call === undefined || NO_COMMIT.test(call.options)) return false
  if (!call.isFollowed || COMMITTED.test(output)) return true

  return (CHANGED.test(output) || /\s(?:-\w*q\w*|--quiet)(?!\S)/.test(call.options)) && !NOT_COMMITTED.test(output)
}

/** Whether a shell command that ended well merged a request. */
export function isMerge(command: string, output = ''): boolean {
  const call = callOf(command, MERGE)

  return call !== undefined && !NO_MERGE.test(call.options) && !(call.isFollowed && NOT_MERGED.test(output))
}

let pending: readonly Deed[] = []
/** What waited before a reload of the mod was taken up again. */
let isRestored = false
let flushing: Promise<boolean> | undefined
/** Grows with every write of this session: a look at the file that began before one may have found the older knight. */
let writes = 0
/** What this conversation has been paid for already. */
type Paid = { files: Set<string>; tasks: Set<string>; merges: Set<string>; agents: Set<string>; open: Set<string>; isUntested: boolean }
const nothingPaid = (): Paid => ({ files: new Set(), tasks: new Set(), merges: new Set(), agents: new Set(), open: new Set(), isUntested: false })
let paid = nothingPaid()

/** Module state starts fresh with every registration. */
export function resetDeeds(): void {
  pending = []
  isRestored = false
  flushing = undefined
  paid = nothingPaid()
}

/** Keeps what waits where a reload of the mod finds it. A write that a reload cuts off may be paid once more. */
async function keepPending($: EngineInterface): Promise<void> {
  if (!isRestored) return
  try {
    await update($, waitingAtom, () => [...pending])
  } catch (error) {
    await logOnce($, 'could not keep the deeds that wait', error)
  }
}

async function restorePending($: EngineInterface): Promise<void> {
  if (isRestored) return
  const kept = await read($, waitingAtom)
  if (isRestored) return
  isRestored = true
  pending = [...kept, ...pending]
  if (pending.length > kept.length) await keepPending($)
}

export function noteDeed($: EngineInterface, deed: Deed): void {
  pending = [...pending, { ...deed }]
  void keepPending($)
}

/** Remembers what is paid once; true the first time. */
function isFirst(seen: Set<string>, key: string): boolean {
  if (seen.has(key)) return false
  seen.add(key)

  return true
}

/** A prompt entered. One the person wrote counts, and lets the files be paid again. */
export function notePrompt($: EngineInterface, isPerson: boolean): void {
  if (!isPerson) return
  paid.files.clear()
  noteDeed($, { kind: 'prompt' })
}

type Call = { tool: string; command?: unknown; file_path?: unknown; notebook_path?: unknown; agentId?: string }
type Ran = { result?: unknown; text?: string; deny?: string; isError?: boolean }

function noteShell($: EngineInterface, command: string, ran: Ran): void {
  const { backgroundTaskId, interrupted } = (ran.result ?? {}) as { backgroundTaskId?: unknown; interrupted?: unknown }
  // a command in the background has not ended, one that was interrupted never did: nobody knows how
  if (typeof backgroundTaskId === 'string' || interrupted === true) return
  if (isCommit(command, outOf(ran))) noteDeed($, { kind: 'commit' })
  if (isMerge(command, outOf(ran)) && isFirst(paid.merges, command.trim())) noteDeed($, { kind: 'merge' })
  if (paid.isUntested && verdictOf(command, outOf(ran)) === 'pass') {
    paid.isUntested = false
    noteDeed($, { kind: 'test' })
  }
}

/** A tool call ended, of the main thread or of a subagent. One that failed or was denied counts nothing. */
export async function noteCall($: EngineInterface, e: Call, ran: Ran): Promise<void> {
  try {
    if (!isOk(ran)) return
    if (e.tool === 'Bash' && typeof e.command === 'string') return noteShell($, e.command, ran)
    const path = e.file_path ?? e.notebook_path
    if (!EDIT_TOOLS.includes(e.tool) || typeof path !== 'string') return
    paid.isUntested = true
    if (isFirst(paid.files, path)) noteDeed($, { kind: 'edit' })
  } catch (error) {
    await logOnce($, 'could not count a call for the knight', error)
  }
}

/** A turn of a subagent ended. Each subagent counts once, however often it is taken up again. */
export function noteAgentEnd($: EngineInterface, e: { agentId?: string; reason: string }): void {
  if (e.agentId !== undefined && e.reason === 'answer' && isFirst(paid.agents, e.agentId)) noteDeed($, { kind: 'agent' })
}

/** The task list as it stands: what this conversation saw open and is done now counts, once per name. */
export async function noteDone($: EngineInterface, items: readonly Item[]): Promise<void> {
  try {
    const nameOf = (i: Item): string => `${i.parent ?? ''}/${i.label}`
    const fresh = items.filter(i => i.status === 'completed' && paid.open.has(nameOf(i)) && isFirst(paid.tasks, nameOf(i)))
    for (const item of items) if (item.status !== 'completed') paid.open.add(nameOf(item))
    if (fresh.length <= TASKS_AT_ONCE) for (const _ of fresh) noteDeed($, { kind: 'task' })
  } catch (error) {
    await logOnce($, 'could not count the tasks for the knight', error)
  }
}

/** Gives the pane what changed; the same knight again draws nothing anew. */
async function show($: EngineInterface, knight: Knight | null, problem: string): Promise<void> {
  if (JSON.stringify(await read($, knightAtom)) !== JSON.stringify(knight)) await update($, knightAtom, () => knight)
  if ((await read($, problemAtom)) !== problem) await update($, problemAtom, () => problem)
}

/** Reads the knight again: other sessions change it too. While its file cannot be read the last one stays. */
export async function refreshKnight($: EngineInterface): Promise<void> {
  try {
    const before = writes
    const file = await readKnight($)
    if (writes !== before) return
    if (file.state === 'broken') await show($, await read($, knightAtom), KNIGHT_UNREADABLE)
    else await show($, file.state === 'ok' ? file.knight : null, '')
  } catch (error) {
    await logOnce($, 'could not show the knight', error)
  }
}

/** Changes the knight in its file and gives the pane the new one; undefined when nothing was written. Every change goes through here. */
export async function editKnight($: EngineInterface, change: KnightChange): Promise<Knight | undefined> {
  const knight = await changeKnight($, change)
  if (knight !== undefined) writes += 1
  try {
    if (knight !== undefined) await show($, knight, '')
    // not awaited: the end of a session must not wait for a second look at a file that is no knight
    else void refreshKnight($)
  } catch (error) {
    await logOnce($, 'could not show the knight', error)
  }

  return knight
}

/** False when the file could not be had. */
async function writePending($: EngineInterface): Promise<boolean> {
  if (!isRestored) await restorePending($)
  const batch = new Set(pending)
  if (batch.size === 0) return true
  const knight = await editKnight($, (k, seed, now) => applyDeeds(k, [...batch], seed, now))
  if (knight === undefined) return false
  pending = pending.filter(d => !batch.has(d))
  await keepPending($)

  return true
}

/** Writes the deeds that wait. A write under way is not doubled: who asks meanwhile gets its end. */
export function flushDeeds($: EngineInterface): Promise<boolean> {
  const running = (flushing ??= writePending($).finally(() => {
    if (flushing === running) flushing = undefined
  }))

  return running
}

/** The conversation ends: its deeds are written, those that came during a write too, and the next one starts its own count. The engine gives the end little time: a file that was not to be had is not asked for twice. */
export async function closeDeeds($: EngineInterface): Promise<void> {
  // before the first wait: the end may be cut short
  paid = nothingPaid()
  if (flushing !== undefined && !(await flushing)) return
  await flushDeeds($)
}

/** From time to time: what waits is written, and what other sessions wrote is shown. */
export async function tickDeeds($: EngineInterface): Promise<void> {
  await flushDeeds($)
  await refreshKnight($)
}
