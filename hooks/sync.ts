import type { EngineInterface } from 'claude-code'

import type { AccountQuota, EditedFile, Item, Limit, Resume, SessionRow } from '../types'
import { labelOf, signedInId, withOwnDir } from './accounts'
import type { Account } from './accounts'
import { buildRows } from './overview'
import { parseQuota, quotaRecord } from './quota'
import { EMPTY_RESUME, parseRecord, parseRegistry, progressRecord } from './share'
import type { ProgressRecord, RegistryEntry } from './share'

const PROGRESS_DIR = 'task-progress'
const SESSIONS_DIR = 'sessions'
const RM_TIMEOUT_MS = 2000
const MAX_SESSIONS = 30
const STALE_RECORD_MS = 24 * 60 * 60 * 1000
const EXTENSION = '.json'
/** One per account directory, kept when its sessions end. Not a `.json` file: those are session records, and one without a live session is removed. */
const QUOTA_FILE = 'account.quota'
const MAX_REMOVALS_PER_POLL = 5
/** A sign-in no directory has is looked up again after this long. */
const SIGN_IN_RETRY_MS = 60_000
const MISSING_DIRECTORY = 'ENOENT'

let hasLogged = false
/** Whether the progress directory was already made private by this process. */
let isDirectorySecured = false
/** The account directory the session's sign-in belongs to, as last looked up; no `dir` when none is signed in to that account. */
let signIn: { id: string; at: number; dir: string | undefined } | undefined
/** The account label of the record published last. */
let lastPublishedAccount: string | undefined
/** The session id of the record published last; undefined until something was published. */
let lastPublishedId: string | undefined

/** Module state starts fresh with every registration, like the state in register.tsx. */
export function resetSyncState(): void {
  isDirectorySecured = false
  lastPublishedId = undefined
  lastPublishedAccount = undefined
  signIn = undefined
}

/** True when the last record was published under another session id (after `/clear`), or another account. */
export async function isRecordStale($: EngineInterface, accounts: readonly Account[]): Promise<boolean> {
  try {
    if (lastPublishedId === undefined) return false

    return (await $.session.id()) !== lastPublishedId || (await signedInLabel($, accounts)) !== lastPublishedAccount
  } catch {
    return false
  }
}

/** A sharing failure is logged once to the debug channel and never reaches the session. */
async function logOnce($: EngineInterface, what: string, error: unknown): Promise<void> {
  if (hasLogged) return
  hasLogged = true
  try {
    await $.ui.log(`task-progress: ${what}: ${String(error)}`, { to: 'debug' })
  } catch {
    // nothing left to tell
  }
}

/** Claude Code's configuration directory: where `sessions/` is and where the progress files go. */
export async function configDir($: EngineInterface): Promise<string> {
  const custom = await $.env.get('CLAUDE_CONFIG_DIR')
  if (custom !== undefined && custom !== '') return custom

  return defaultDir($)
}

async function defaultDir($: EngineInterface): Promise<string> {
  return `${(await $.env.get('HOME')) ?? ''}/.claude`
}

/** The id of the account the session is signed in to; undefined when it is not told. */
async function accountId($: EngineInterface): Promise<string | undefined> {
  try {
    const { accountId: id } = await $.session.identity()
    if (id !== undefined && id !== '') return id
  } catch {
    // another mod may keep it back; the desktop app also says it in the environment
  }

  return (await $.env.get('CLAUDE_CODE_ACCOUNT_UUID')) || undefined
}

/**
 * The directory of the account the session is signed in to; undefined when none is known to be. The desktop app can run twice with
 * two accounts over the one `~/.claude`, so the directory alone does not tell. That one is asked last: its file is the one they share.
 */
async function signedInDir($: EngineInterface, accounts: readonly Account[]): Promise<string | undefined> {
  const id = await accountId($)
  if (id === undefined) return undefined
  const now = await $.clock.now()
  if (signIn?.id === id && (signIn.dir !== undefined || now - signIn.at < SIGN_IN_RETRY_MS)) return signIn.dir
  const shared = await defaultDir($)
  const dirs = withOwnDir(accounts, await configDir($)).map(a => a.dir)
  let dir: string | undefined
  for (const d of [...dirs.filter(d => d !== shared), ...dirs.filter(d => d === shared)]) {
    if (signedInId(await readText($, d === shared ? `${shared}.json` : `${d}/.claude.json`)) !== id) continue
    dir = d
    break
  }
  signIn = { id, at: now, dir }

  return dir
}

/** The label of the account the session is signed in to; undefined when that is not known or has none. */
async function signedInLabel($: EngineInterface, accounts: readonly Account[]): Promise<string | undefined> {
  const dir = await signedInDir($, accounts)

  return dir === undefined ? undefined : labelOf(accounts, dir) || undefined
}

/** Where the figures of the session's account are kept: the account it is signed in to, else its configuration directory. */
async function accountDir($: EngineInterface, accounts: readonly Account[]): Promise<string> {
  return (await signedInDir($, accounts)) ?? (await configDir($))
}

const recordPath = (root: string, sessionId: string): string => `${root}/${PROGRESS_DIR}/${sessionId}.json`

/** Claude Code's own `sessions/` is 0700; the task titles published here get the same privacy, once per process. */
async function secureDirectory($: EngineInterface, dir: string): Promise<void> {
  if (isDirectorySecured) return
  isDirectorySecured = true
  try {
    await $.process.run(['chmod', '700', dir], { timeoutMs: RM_TIMEOUT_MS })
  } catch (error) {
    await logOnce($, 'could not make the progress directory private', error)
  }
}

/** Writes this session's progress where the other sessions' panes look for it. */
export async function publishProgress($: EngineInterface, accounts: readonly Account[], items: ReadonlyArray<Item>, resume: Resume = EMPTY_RESUME, files: readonly EditedFile[] = []): Promise<void> {
  try {
    const id = await $.session.id()
    lastPublishedId = id
    const root = await configDir($)
    const account = await signedInLabel($, accounts)
    lastPublishedAccount = account
    await $.fs.write(recordPath(root, id), JSON.stringify(progressRecord(id, items, await $.clock.now(), resume, files, account)))
    await secureDirectory($, `${root}/${PROGRESS_DIR}`)
  } catch (error) {
    await logOnce($, 'could not publish progress', error)
  }
}

/** Keeps the account's quota windows as this session's last response reported them, for the panes of every account. */
export async function publishQuota($: EngineInterface, accounts: readonly Account[], limits: readonly Limit[]): Promise<void> {
  if (limits.length === 0) return
  try {
    await $.fs.write(`${await accountDir($, accounts)}/${PROGRESS_DIR}/${QUOTA_FILE}`, quotaRecord(limits, await $.clock.now()))
  } catch (error) {
    await logOnce($, 'could not publish the quota', error)
  }
}

/** The last known quota of every account directory that has one; a file caught half-written keeps what `known` has of it. */
export async function readQuotas($: EngineInterface, accounts: readonly Account[], known: readonly AccountQuota[]): Promise<AccountQuota[]> {
  const own = withOwnDir([], await accountDir($, accounts))[0]?.dir ?? ''
  const read = await Promise.all(
    withOwnDir(accounts, own).map(async ({ dir, label }): Promise<AccountQuota[]> => {
      const quota = parseQuota((await readText($, `${dir}/${PROGRESS_DIR}/${QUOTA_FILE}`)) ?? '')

      const isOwn = dir === own

      return quota === undefined ? known.filter(k => k.account === label && k.isOwn === isOwn) : [{ account: label, isOwn, ...quota }]
    }),
  )

  return read.flat()
}

/** This session's own name and account label, from Claude Code's registry; empty when it cannot be read. */
export async function readOwnEntry($: EngineInterface, accounts: readonly Account[]): Promise<{ name: string; isUserNamed: boolean; account: string }> {
  try {
    const root = await configDir($)
    const id = await $.session.id()
    for (const file of await listJson($, `${root}/${SESSIONS_DIR}`)) {
      const entry = parseRegistry((await readText($, `${root}/${SESSIONS_DIR}/${file.name}`)) ?? '')
      if (entry?.sessionId === id) return { name: entry.name, isUserNamed: entry.isUserNamed, account: labelOf(accounts, await accountDir($, accounts)) }
    }
  } catch (error) {
    await logOnce($, 'could not read the own session name', error)
  }

  return { name: '', isUserNamed: false, account: '' }
}

/** Removes a record, the own one when the session ends. The file API cannot delete, so `rm -f` does. */
export async function removeRecord($: EngineInterface, sessionId: string): Promise<void> {
  try {
    await $.process.run(['rm', '-f', recordPath(await configDir($), sessionId)], { timeoutMs: RM_TIMEOUT_MS })
  } catch (error) {
    await logOnce($, 'could not remove a progress file', error)
  }
}

type Listed = { name: string; mtimeMs: number }

/** The `.json` files of a directory; a directory that is not there is an empty one, any other failure is thrown. */
async function listJson($: EngineInterface, dir: string): Promise<Listed[]> {
  try {
    const entries = await $.fs.list(dir)

    return entries.filter(f => f.kind === 'file' && f.name.endsWith(EXTENSION)).map(f => ({ name: f.name, mtimeMs: f.mtimeMs }))
  } catch (error) {
    if (String(error).includes(MISSING_DIRECTORY)) return []
    throw error
  }
}

async function readText($: EngineInterface, path: string): Promise<string | undefined> {
  try {
    const text = await $.fs.read(path)

    return typeof text === 'string' ? text : undefined
  } catch {
    return undefined
  }
}

/**
 * One account directory: its registry entries (labelled) and the records of its live sessions.
 * Reads at most 30 registry files; records of sessions that are gone are removed once a day old, at most 5 per
 * poll, only in the own directory (`isOwn`), and only after a complete read of the registry (never from a capped
 * or partly unreadable one, which could mistake a live session's record for an orphan).
 */
async function readAccount($: EngineInterface, account: Account, isOwn: boolean, now: number): Promise<{ entries: RegistryEntry[]; records: ProgressRecord[] }> {
  const root = account.dir
  const entries: RegistryEntry[] = []
  const listed = await listJson($, `${root}/${SESSIONS_DIR}`)
  for (const file of listed.slice(0, MAX_SESSIONS)) {
    const text = await readText($, `${root}/${SESSIONS_DIR}/${file.name}`)
    const entry = text === undefined ? undefined : parseRegistry(text)
    if (entry !== undefined) entries.push({ ...entry, account: account.label })
  }
  const alive = new Set(entries.map(e => e.sessionId))
  const isRegistryComplete = listed.length <= MAX_SESSIONS && entries.length === listed.length
  let removals = 0
  const records: ProgressRecord[] = []
  for (const file of await listJson($, `${root}/${PROGRESS_DIR}`)) {
    const id = file.name.slice(0, -EXTENSION.length)
    if (alive.has(id)) {
      const text = await readText($, `${root}/${PROGRESS_DIR}/${file.name}`)
      const record = text === undefined ? undefined : parseRecord(text)
      if (record !== undefined && record.sessionId === id) records.push(record)
    } else if (isOwn && isRegistryComplete && removals < MAX_REMOVALS_PER_POLL && now - file.mtimeMs > STALE_RECORD_MS) {
      removals += 1
      await removeRecord($, id)
    }
  }

  return { entries, records }
}

/** The other sessions of every account as rows, or undefined when this poll failed (the pane keeps the last rows). */
export async function pollSessions($: EngineInterface, accounts: readonly Account[]): Promise<SessionRow[] | undefined> {
  try {
    const own = await configDir($)
    const now = await $.clock.now()
    const entries: RegistryEntry[] = []
    const records: ProgressRecord[] = []
    const ownDir = withOwnDir([], own)[0]?.dir
    for (const account of withOwnDir(accounts, own)) {
      const read = await readAccount($, account, account.dir === ownDir, now)
      entries.push(...read.entries)
      records.push(...read.records)
    }

    return buildRows(await $.session.id(), entries, records)
  } catch (error) {
    await logOnce($, 'could not read the other sessions', error)

    return undefined
  }
}
