import type { EngineInterface } from 'claude-code'

import type { Knight } from '../types'
import { levelOf, newKnight, parseKnight } from './knight'
import { logOnce } from './watch'

/**
 * The one file of the knight, which every session of every account changes. A change is made under a lock file: its creation is one step
 * for everybody, while `ifVersion` on the file itself holds only among sessions of one configuration directory.
 */
const FOLDER = 'task-progress'
const FILE = 'knight.json'
const BACKUP = 'knight.bak.json'
const LOCK = 'knight.lock'
const MISSING = 'ENOENT'
/** Another call holds the file for a moment; any other failure, such as a full disk, is there the next time too. */
const HELD = /\b(?:EBUSY|ELOCKED)\b/

/** A lock as old as this belongs to a session that is gone. */
export const LOCK_STALE_MS = 10_000
/** A session that held its lock this long, such as one that slept, writes nothing: another may soon take the lock for a dead one. */
const LOCK_HOLD_MS = 5000
const LOCK_TRIES = 8
const LOCK_WAIT_MS = 60
/** After a dead lock was removed: longer than another session needs between its own look at that lock and its removal. */
const LOCK_SETTLE_MS = 100
const REREAD_MS = 150
const SEEDS = 2 ** 32
const TOKEN = /^[0-9a-z]{4,16}$/

export type KnightFile = { state: 'ok'; knight: Knight } | { state: 'none' } | { state: 'broken' }
export type KnightChange = (knight: Knight, seed: number, now: number) => Knight
type Look = { state: 'ok'; knight: Knight; text: string } | { state: 'none' } | { state: 'broken' }

const newToken = (): string => Math.random().toString(36).slice(2, 14).padEnd(4, '0')
const tempOf = (dir: string, token: string): string => `${dir}/${FILE}.${token}.tmp`

/** The folder shared by all accounts; undefined where the environment names no absolute one. */
async function folderOf($: EngineInterface): Promise<string | undefined> {
  const data = await $.env.get('XDG_DATA_HOME')
  if (data?.startsWith('/')) return `${data}/${FOLDER}`
  const home = await $.env.get('HOME')
  if (home?.startsWith('/')) return `${home}/.local/share/${FOLDER}`
  await logOnce($, 'no folder for the knight', new Error('neither XDG_DATA_HOME nor HOME is an absolute path'))

  return undefined
}

async function lookOnce($: EngineInterface, dir: string): Promise<Look> {
  try {
    const text = await $.fs.read(`${dir}/${FILE}`)
    const knight = parseKnight(text)

    return knight === undefined ? { state: 'broken' } : { state: 'ok', knight, text }
  } catch (error) {
    if (String(error).includes(MISSING)) return { state: 'none' }
    await logOnce($, 'could not read the knight', error)

    return { state: 'broken' }
  }
}

/** The file as it stands; what is no knight is read once more, as somebody may be writing it. */
async function look($: EngineInterface, dir: string): Promise<Look> {
  const first = await lookOnce($, dir)
  if (first.state !== 'broken') return first
  await $.clock.sleep(REREAD_MS)

  return lookOnce($, dir)
}

export async function readKnight($: EngineInterface): Promise<KnightFile> {
  try {
    const dir = await folderOf($)
    if (dir === undefined) return { state: 'none' }
    const seen = await look($, dir)

    return seen.state === 'ok' ? { state: 'ok', knight: seen.knight } : seen
  } catch (error) {
    await logOnce($, 'could not read the knight', error)

    return { state: 'broken' }
  }
}

async function createLock($: EngineInterface, dir: string, token: string): Promise<boolean> {
  return (await $.fs.write(`${dir}/${LOCK}`, token, { ifVersion: 0 })).isSet
}

async function isMine($: EngineInterface, dir: string, token: string): Promise<boolean> {
  try {
    return (await $.fs.read(`${dir}/${LOCK}`)) === token
  } catch (error) {
    if (String(error).includes(MISSING)) return false
    throw error
  }
}

/** Removes the lock of a session that is gone, and what it left half written. False when the lock is alive, or somebody was faster. */
async function clearDeadLock($: EngineInterface, dir: string): Promise<boolean> {
  try {
    const { mtimeMs, version } = await $.fs.stat(`${dir}/${LOCK}`)
    if (version === undefined || Math.abs((await $.clock.now()) - mtimeMs) <= LOCK_STALE_MS) return false
    const token = await $.fs.read(`${dir}/${LOCK}`)
    const { isDeleted } = await $.fs.remove(`${dir}/${LOCK}`, { ifVersion: version })
    if (isDeleted && TOKEN.test(token)) await dropTemp($, dir, token)

    return isDeleted
  } catch (error) {
    if (String(error).includes(MISSING)) return false
    throw error
  }
}

/** One try for the lock. Two sessions may see the same dead one: whoever removed it waits, and looks whether its own lock still stands. */
async function tryLock($: EngineInterface, dir: string, token: string): Promise<boolean> {
  if (await createLock($, dir, token)) return true
  if (!(await clearDeadLock($, dir)) || !(await createLock($, dir, token))) return false
  await $.clock.sleep(LOCK_SETTLE_MS)

  return isMine($, dir, token)
}

/** When the lock was taken; undefined when others held it all the time. */
async function takeLock($: EngineInterface, dir: string, token: string): Promise<number | undefined> {
  for (let tries = 0; tries < LOCK_TRIES; tries += 1) {
    if (tries > 0) await $.clock.sleep(LOCK_WAIT_MS + Math.floor(Math.random() * LOCK_WAIT_MS))
    const since = await $.clock.now()
    try {
      if (await tryLock($, dir, token)) return since
    } catch (error) {
      if (!HELD.test(String(error))) throw error
    }
  }

  return undefined
}

/** Removes the lock when it is still this session's own. One that stays is taken for dead after a while. */
async function dropLock($: EngineInterface, dir: string, token: string): Promise<void> {
  try {
    const { version } = await $.fs.stat(`${dir}/${LOCK}`)
    if (version !== undefined && (await isMine($, dir, token))) await $.fs.remove(`${dir}/${LOCK}`, { ifVersion: version })
  } catch (error) {
    if (!String(error).includes(MISSING)) await logOnce($, 'could not unlock the knight', error)
  }
}

async function dropTemp($: EngineInterface, dir: string, token: string): Promise<void> {
  try {
    await $.fs.remove(tempOf(dir, token))
  } catch {
    // most often there is none
  }
}

/** Writes the whole text beside the file and moves it there in one step, while the lock is still held. False when it is not. */
async function replaceFile($: EngineInterface, dir: string, text: string, lock: { token: string; since: number }): Promise<boolean> {
  const temp = tempOf(dir, lock.token)
  try {
    await $.fs.write(temp, text)
    if ((await $.clock.now()) - lock.since <= LOCK_HOLD_MS && (await isMine($, dir, lock.token))) {
      await $.fs.rename(temp, `${dir}/${FILE}`)

      return true
    }
  } catch (error) {
    await dropTemp($, dir, lock.token)
    throw error
  }
  await dropTemp($, dir, lock.token)

  return false
}

/** The copy that is there, if it is of a knight further on: the file was lost since, and the copy is all that is left. */
async function hasBetterBackup($: EngineInterface, dir: string, knight: Knight): Promise<boolean> {
  try {
    const kept = parseKnight(await $.fs.read(`${dir}/${BACKUP}`))
    if (kept === undefined || kept.hall.length < knight.hall.length) return false

    return kept.hall.length > knight.hall.length || kept.essence > knight.essence
  } catch (error) {
    if (String(error).includes(MISSING)) return false
    throw error
  }
}

/** Keeps the file as it was before the knight reached a new level. */
async function keepBackup($: EngineInterface, dir: string, knight: Knight, text: string): Promise<void> {
  try {
    if (await hasBetterBackup($, dir, knight)) return
    await $.fs.write(`${dir}/${BACKUP}`, text)
  } catch (error) {
    await logOnce($, 'could not keep a copy of the knight', error)
  }
}

async function changeLocked($: EngineInterface, dir: string, change: KnightChange, lock: { token: string; since: number }): Promise<Knight | undefined> {
  const seen = await look($, dir)
  if (seen.state === 'broken') return undefined
  const now = await $.clock.now()
  const before = seen.state === 'ok' ? seen.knight : newKnight(now)
  const after = change(before, Math.floor(Math.random() * SEEDS), now)
  if (after === before) return before
  const text = JSON.stringify(after)
  if (parseKnight(text) === undefined) throw new Error('the change made no knight')
  if (!(await replaceFile($, dir, text, lock))) return undefined
  if (seen.state === 'ok' && levelOf(after.essence) > levelOf(before.essence)) await keepBackup($, dir, before, seen.text)

  return after
}

/**
 * Changes the knight in its file: read, changed and written under the lock, so that no session writes over another's. The knight as it
 * was written, or undefined when nothing was: the lock was not to be had, the file is no knight, or the write failed. Never throws.
 */
export async function changeKnight($: EngineInterface, change: KnightChange): Promise<Knight | undefined> {
  const token = newToken()
  let dir: string | undefined
  try {
    dir = await folderOf($)
    if (dir === undefined) return undefined
    const since = await takeLock($, dir, token)

    return since === undefined ? undefined : await changeLocked($, dir, change, { token, since })
  } catch (error) {
    await logOnce($, 'could not write the knight', error)

    return undefined
  } finally {
    if (dir !== undefined) await dropLock($, dir, token)
  }
}
