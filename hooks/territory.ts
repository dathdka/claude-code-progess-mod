import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { EditedFile, OwnEdit, SessionRow } from '../types'
import { fitCells } from './territorymap'
import type { PaneLine } from './style'

const edits = atom({ plugin: 'task-progress', key: 'edits' } as const, [] as OwnEdit[])
const sessions = atom({ plugin: 'task-progress', key: 'sessions' } as const, [] as SessionRow[])

/** Files a session remembers and publishes, the latest first. */
export const FILES_MAX = 40
/** A longer path is left out, not cut: a cut path could match another file and warn about a clash that is not there. */
const PATH_MAX = 300
const NAME_MAX = 60
export const CLASH_MS = 60 * 60_000
/** A file edited again does not rewrite the record sooner than this after the last write. */
export const PUBLISH_MS = 5000
const MINUTE_MS = 60_000
const EDIT_TOOLS: readonly string[] = ['Edit', 'Write', 'NotebookEdit']
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g

/** Another session's edit of one file. */
export type Clash = { path: string; sessionId: string; name: string; at: number }

let publishedAt = Number.NEGATIVE_INFINITY
/** An edit the record does not carry yet. */
let isUnpublished = false
/** Notes already given: one per file, other session and reader (a subagent does not tell the main thread). */
const told = new Set<string>()

/** Module state starts fresh with every registration. */
export function resetTerritory(): void {
  publishedAt = Number.NEGATIVE_INFINITY
  isUnpublished = false
  told.clear()
}

/** The conversation ends: its edits are not those of the next one, whose model has seen no warning yet. */
export async function closeTerritory($: EngineInterface): Promise<void> {
  resetTerritory()
  await update($, edits, () => [])
}

/** The absolute path a call reads or edits; undefined for any other call. */
function touchedPath(tool: string, input: Record<string, unknown>): string | undefined {
  if (tool !== 'Read' && !EDIT_TOOLS.includes(tool)) return undefined
  const raw = input.file_path ?? input.notebook_path
  if (typeof raw !== 'string') return undefined
  const path = raw.replace(CONTROL_CHARS, '')

  return path === raw && path.startsWith('/') && path.length <= PATH_MAX ? path : undefined
}

/** The list with this edit in front; `isNew` when the file was not in it. */
export function noteFile(list: readonly OwnEdit[], path: string, now: number): { edits: OwnEdit[]; isNew: boolean } {
  const before = list.find(e => e.path === path)
  const entry = { path, at: now, count: (before?.count ?? 0) + 1 }

  return { edits: [entry, ...list.filter(e => e.path !== path)].slice(0, FILES_MAX), isNew: before === undefined }
}

/** The files of another session's record: each entry is checked alone, so a bad one costs only itself. */
export function parseFiles(value: unknown): EditedFile[] | undefined {
  if (!Array.isArray(value)) return undefined
  const files = value.slice(0, FILES_MAX).flatMap((item: unknown): EditedFile[] => {
    const { path: raw, at } = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>
    const path = typeof raw === 'string' ? raw.replace(CONTROL_CHARS, '') : ''

    return path.startsWith('/') && path.length <= PATH_MAX && typeof at === 'number' && Number.isFinite(at) && at >= 0 ? [{ path, at }] : []
  })

  return files.length === 0 ? undefined : files
}

/** The other sessions that edited `path` in the last hour. */
export function clashesOn(path: string, rows: readonly SessionRow[], now: number): Clash[] {
  return rows.flatMap(r =>
    (r.files ?? []).filter(f => f.path === path && now - f.at <= CLASH_MS).map(f => ({ path, sessionId: r.sessionId, name: r.name.slice(0, NAME_MAX), at: f.at })),
  )
}

/** The files both this and another session edited in the last hour, the latest edit of the other first. */
export function sharedClashes(own: readonly OwnEdit[], rows: readonly SessionRow[], now: number): Clash[] {
  return own
    .filter(e => now - e.at <= CLASH_MS)
    .flatMap(e => clashesOn(e.path, rows, now))
    .sort((a, b) => b.at - a.at)
}

const minutesSince = (at: number, now: number): number => Math.max(0, Math.floor((now - at) / MINUTE_MS))
export const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

export function ageText(at: number, now: number): string {
  const minutes = minutesSince(at, now)

  return minutes === 0 ? 'vừa xong' : `${minutes}m trước`
}

/** The one alarm row of the task view: the latest clash, the others counted. */
export function alarmLine(clashes: readonly Clash[], now: number, width: number): PaneLine | undefined {
  const [first] = clashes
  if (first === undefined) return undefined
  const more = clashes.length > 1 ? ` +${clashes.length - 1}` : ''
  const text = `⚠ ${first.name} cũng vừa sửa ${fileName(first.path)} (${ageText(first.at, now)})`
  const cut = fitCells(text, Math.max(0, width - more.length)).trimEnd()

  return { text: `${cut}${more}`, tone: 'lamp', isBold: true }
}

/** What the model is told; the name and the path are quoted, they come from another session's files. */
export function clashNote(clash: Clash, now: number): string {
  return `task-progress: another live Claude session, ${JSON.stringify(clash.name)}, edited ${JSON.stringify(clash.path)} ${minutesSince(clash.at, now)}m ago. Re-read the file before you rely on it, and tell the user before you overwrite that session's work.`
}

/** The clashes of the file a call is about to read or edit; asked before the call, while the file is as the other session left it. */
export async function clashBefore($: EngineInterface, tool: string, input: Record<string, unknown>): Promise<Clash[]> {
  try {
    const path = touchedPath(tool, input)

    return path === undefined ? [] : clashesOn(path, await read($, sessions), await $.clock.now())
  } catch {
    return [] // a warning must never reach the tool call
  }
}

/** A call that worked: an edit is remembered (`isDue`: write the record now) and clashes not yet told become notes. */
export async function afterCall($: EngineInterface, call: { tool: string; agentId?: string }, clashes: readonly Clash[]): Promise<{ notes: string[]; isDue: boolean }> {
  let notes: string[] = []
  try {
    const now = await $.clock.now()
    notes = clashes.flatMap(c => {
      const key = `${call.agentId ?? ''}|${c.sessionId}|${c.path}`
      if (told.has(key)) return []
      told.add(key)

      return [clashNote(c, now)]
    })
    const path = EDIT_TOOLS.includes(call.tool) ? touchedPath(call.tool, call as unknown as Record<string, unknown>) : undefined
    if (path === undefined) return { notes, isDue: false }
    let isNew = false
    await update($, edits, list => {
      const next = noteFile(list, path, now)
      isNew = next.isNew

      return next.edits
    })
    const isDue = isNew || now - publishedAt >= PUBLISH_MS
    if (isDue) publishedAt = now
    isUnpublished = !isDue

    return { notes, isDue }
  } catch {
    return { notes, isDue: false }
  }
}

/** True once after edits the record was not written for: the poll writes it then. */
export function takeUnpublished(): boolean {
  const was = isUnpublished
  isUnpublished = false

  return was
}

/** This session's files as its record carries them. */
export async function ownFiles($: EngineInterface): Promise<EditedFile[]> {
  return (await read($, edits)).map(({ path, at }) => ({ path, at }))
}
