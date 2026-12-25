import type { EditedFile, Item, Resume } from '../types'
import { LABEL } from './accounts'
import { truncate } from './style'
import { parseFiles } from './territory'

export const RECORD_VERSION = 1
export const CURRENT_MAX = 60
/** The longest prompt, reply or next step a record carries. */
export const TEXT_MAX = 80
export const EMPTY_RESUME: Resume = { lastPrompt: '', reply: '', next: '', asks: false, isAsking: false, askingTool: '', askingSince: 0, lastTurnAt: 0 }

/** What a session publishes about its own task list: one small JSON file per session. */
export type ProgressRecord = {
  v: typeof RECORD_VERSION
  sessionId: string
  done: number
  total: number
  current: string
  updatedAt: number
  lastPrompt?: string
  reply?: string
  next?: string
  asks?: true
  waiting?: 'permission'
  waitingSince?: number
  /** The tool the open permission dialog asks about; its name alone, never its input. */
  waitingTool?: string
  lastTurnAt?: number
  /** The label of the account the session is signed in to, when it could tell: sessions of two accounts may share a directory. */
  account?: string
  /** The files the session edited lately; older versions of the mod ignore them. */
  files?: EditedFile[]
}

/** The facts the pane uses from Claude Code's own `~/.claude/sessions/<pid>.json`. */
export type RegistryEntry = {
  sessionId: string
  pid: number
  name: string
  kind: string
  status: string
  statusSince: number
  startedAt: number
  /** Started by the desktop app, whose sidebar lists it. */
  isFromApp: boolean
  /** The user gave the name; false for one Claude Code made up. */
  isUserNamed: boolean
  /** The label of the account directory it was read from; set by the reader, not by `parseRegistry`. */
  account?: string
}

/** The resume fields a record carries: only those set, so a session with none writes the v0.11.0 shape. */
function resumeFields(r: Resume): Partial<ProgressRecord> {
  return {
    ...(r.lastPrompt === '' ? {} : { lastPrompt: truncate(r.lastPrompt, TEXT_MAX) }),
    ...(r.reply === '' ? {} : { reply: truncate(r.reply, TEXT_MAX) }),
    ...(r.next === '' ? {} : { next: truncate(r.next, TEXT_MAX) }),
    ...(r.asks ? { asks: true as const } : {}),
    ...(r.isAsking ? { waiting: 'permission' as const, waitingSince: r.askingSince, ...(r.askingTool === '' ? {} : { waitingTool: truncate(r.askingTool, TEXT_MAX) }) } : {}),
    ...(r.lastTurnAt === 0 ? {} : { lastTurnAt: r.lastTurnAt }),
  }
}

export function progressRecord(sessionId: string, items: ReadonlyArray<Item>, now: number, resume: Resume = EMPTY_RESUME, files: readonly EditedFile[] = [], account?: string): ProgressRecord {
  const current = items.find(i => i.status === 'in_progress')?.label ?? ''

  return {
    v: RECORD_VERSION,
    sessionId,
    done: items.filter(i => i.status === 'completed').length,
    total: items.length,
    current: truncate(current, CURRENT_MAX),
    updatedAt: now,
    ...resumeFields(resume),
    ...(account === undefined ? {} : { account }),
    ...(files.length === 0 ? {} : { files: [...files] }),
  }
}

function parseObject(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text)

    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g

/** Text from another session's file is drawn in this pane: a newline or an escape in it must not split a row. */
const plain = (value: string): string => value.replace(CONTROL_CHARS, ' ')

const optionalText = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? truncate(plain(value), TEXT_MAX) : undefined

const APP_ENTRYPOINT = 'claude-desktop'
/** A whole line that only says the work is over; one that goes on ("…, chờ bạn merge") is a next step. */
const NOTHING_LEFT = /^(?:(?:đã )?xong(?: hết| rồi)?|(?:(?:đã )?xong(?: hết| rồi)?[\s,.:;–-]+)?(?:không còn (?:việc|bước)(?: nào| gì)?(?: nữa)?|hết việc(?: rồi)?)|(?:(?:all )?done[\s,.:;–-]+)?(?:nothing (?:left|more)(?: to do)?|no (?:next|further|more) steps?)|(?:all )?done)[\s.!]*$/i

/** The next step a session named; '' for a line that says there is none, which would leave the session waiting for nobody. */
export const nextStep = (line: string): string => (NOTHING_LEFT.test(line.normalize('NFC').trim()) ? '' : line)

/** Each resume field is checked alone: a bad one is left out, the record kept. */
function parseResume(o: Record<string, unknown>): Partial<ProgressRecord> {
  const lastPrompt = optionalText(o.lastPrompt)
  const reply = optionalText(o.reply)
  // older versions of the mod write the line as it was said
  const next = optionalText(nextStep(text(o.next)))
  const isAsking = o.waiting === 'permission' && isCount(o.waitingSince)
  const waitingTool = isAsking ? optionalText(o.waitingTool) : undefined
  const files = parseFiles(o.files)

  return {
    ...(lastPrompt === undefined ? {} : { lastPrompt }),
    ...(reply === undefined ? {} : { reply }),
    ...(next === undefined ? {} : { next }),
    ...(o.asks === true ? { asks: true as const } : {}),
    ...(isAsking ? { waiting: 'permission' as const, waitingSince: o.waitingSince as number } : {}),
    ...(waitingTool === undefined ? {} : { waitingTool }),
    ...(isCount(o.lastTurnAt) ? { lastTurnAt: o.lastTurnAt } : {}),
    ...(typeof o.account === 'string' && LABEL.test(o.account) ? { account: o.account } : {}),
    ...(files === undefined ? {} : { files }),
  }
}

/** A half-written or foreign file is not an error: it is simply not a record. */
export function parseRecord(raw: string): ProgressRecord | undefined {
  const o = parseObject(raw)
  if (o === undefined || o.v !== RECORD_VERSION) return undefined
  const { sessionId, done, total, current, updatedAt } = o
  if (typeof sessionId !== 'string' || sessionId === '' || typeof current !== 'string') return undefined
  if (!isCount(done) || !isCount(total) || !isCount(updatedAt)) return undefined

  return { v: RECORD_VERSION, sessionId, done, total, current: truncate(plain(current), CURRENT_MAX), updatedAt, ...parseResume(o) }
}

export function parseRegistry(raw: string): RegistryEntry | undefined {
  const o = parseObject(raw)
  if (o === undefined || typeof o.sessionId !== 'string' || o.sessionId === '' || !isCount(o.pid)) return undefined

  return {
    sessionId: o.sessionId,
    pid: o.pid,
    name: plain(text(o.name)),
    isUserNamed: text(o.nameSource) === 'user',
    kind: text(o.kind),
    status: plain(text(o.status)),
    statusSince: isCount(o.statusUpdatedAt) ? o.statusUpdatedAt : 0,
    startedAt: isCount(o.startedAt) ? o.startedAt : 0,
    isFromApp: text(o.entrypoint) === APP_ENTRYPOINT,
  }
}
