import type { EngineInterface } from 'claude-code'

/**
 * For tests only: the few calls of the engine that the knight's file needs, over files in memory. The kit's own `$` has no file calls.
 * Every call yields before and after its work, so two sessions really run through each other; `$.clock.sleep` moves the time by itself.
 */
type File = { text: string; version: number; mtimeMs: number }
type Op = 'read' | 'write' | 'stat' | 'remove' | 'rename'
export type FakeEngine = {
  $: EngineInterface
  now: number
  env: Record<string, string>
  files: Map<string, File>
  /** Each call that changed a file, in order. */
  changes: string[]
  logs: string[]
  /** Runs before each call: a throw fails it, a wait holds it. */
  before: (op: Op, path: string) => Promise<void> | void
  /** Runs between the check of a conditional remove and the removal, as another configuration directory can. */
  betweenRemove: () => Promise<void> | void
  /** Runs once a file was read and before its text arrives. */
  afterRead: (path: string) => Promise<void> | void
  put: (path: string, text: string, mtimeMs?: number) => void
  text: (path: string) => string | undefined
  names: () => string[]
}

const YIELDS = 3
/** One yield stands for about a millisecond, so that who sleeps longer comes later. */
const pause = async (yields = YIELDS): Promise<void> => {
  for (let i = 0; i < yields; i += 1) await Promise.resolve()
}
const missing = (op: Op): Error => new Error(`$.fs.${op} failed: ENOENT`)

export function fakeEngine(now: number): FakeEngine {
  let version = 0
  const state = new Map<string, { value: unknown; version: number }>()
  const put = (path: string, text: string, mtimeMs = world.now): void => {
    version += 1
    world.files.set(path, { text, version, mtimeMs })
  }
  const begin = async (op: Op, path: string): Promise<void> => {
    await pause()
    await world.before(op, path)
  }
  const world: FakeEngine = {
    $: undefined as unknown as EngineInterface,
    now,
    env: { HOME: '/home/me' },
    files: new Map(),
    changes: [],
    logs: [],
    before: () => undefined,
    betweenRemove: () => undefined,
    afterRead: () => undefined,
    put,
    text: path => world.files.get(path)?.text,
    names: () => [...world.files.keys()].sort(),
  }
  const fs = {
    read: async (path: string) => {
      await begin('read', path)
      const file = world.files.get(path)
      if (file === undefined) throw missing('read')
      await world.afterRead(path)
      await pause()

      return file.text
    },
    stat: async (path: string) => {
      await begin('stat', path)
      const file = world.files.get(path)
      if (file === undefined) throw missing('stat')

      return { kind: 'file', size: file.text.length, mtimeMs: file.mtimeMs, isLink: false, version: file.version }
    },
    write: async (path: string, text: string, options?: { ifVersion: number }) => {
      await begin('write', path)
      const standing = world.files.get(path)?.version ?? 0
      if (options !== undefined && options.ifVersion !== standing) return { isSet: false, version: standing }
      world.changes.push(`write ${path}`)
      // a reader can find a file half written
      put(path, text.slice(0, text.length / 2))
      if (options === undefined) await pause()
      put(path, text)
      const landed = version
      await pause()

      return options === undefined ? undefined : { isSet: true, version: landed }
    },
    remove: async (path: string, options?: { ifVersion: number }) => {
      await begin('remove', path)
      const standing = world.files.get(path)?.version ?? 0
      if (options === undefined && standing === 0) throw missing('remove')
      if (options !== undefined && options.ifVersion !== standing) return { isDeleted: false, version: standing }
      if (options !== undefined) await world.betweenRemove()
      world.changes.push(`remove ${path}`)
      world.files.delete(path)
      await pause()

      return options === undefined ? undefined : { isDeleted: true, version: 0 }
    },
    rename: async (from: string, to: string) => {
      await begin('rename', to)
      const file = world.files.get(from)
      if (file === undefined) throw missing('rename')
      world.changes.push(`rename ${to}`)
      world.files.delete(from)
      put(to, file.text, file.mtimeMs)
      await pause()
    },
  }
  const clock = {
    now: async () => world.now,
    sleep: async (ms: number) => {
      const until = world.now + ms
      await pause(ms)
      world.now = Math.max(world.now, until)
    },
  }
  const states = {
    get: async ({ key }: { key: string }) => state.get(key) ?? { value: undefined, version: 0 },
    set: async ({ key }: { key: string }, value: unknown, options?: { ifVersion?: number }) => {
      const standing = state.get(key)?.version ?? 0
      if (options?.ifVersion !== undefined && options.ifVersion !== standing) return { isSet: false, version: standing }
      state.set(key, { value, version: standing + 1 })

      return { isSet: true, version: standing + 1 }
    },
  }
  const ui = { log: async (text: string) => void world.logs.push(text) }
  world.$ = { fs, clock, state: states, ui, env: { get: async (name: string) => world.env[name] } } as unknown as EngineInterface

  return world
}
