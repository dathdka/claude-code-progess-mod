import { expect, test } from 'claude-code/testing'

import type { Knight } from '../types'
import { fakeEngine } from './fakeengine'
import type { FakeEngine } from './fakeengine'
import { applyDeeds, levelOf, newKnight } from './knight'
import { LOCK_STALE_MS, changeKnight, readKnight } from './knightstore'
import { resetWatchState } from './watch'

const NOW = 1_700_000_000_000
const DIR = '/home/me/.local/share/task-progress'
const FILE = `${DIR}/knight.json`
const LOCK = `${DIR}/knight.lock`
const BACKUP = `${DIR}/knight.bak.json`

const world = (): FakeEngine => {
  resetWatchState()

  return fakeEngine(NOW)
}
const saved = (essence: number): string => JSON.stringify({ ...newKnight(NOW), essence })
const add = (essence: number) => (k: Knight): Knight => ({ ...k, essence: k.essence + essence })
const essenceIn = (w: FakeEngine): number => JSON.parse(w.text(FILE) ?? '{}').essence

test('a machine without a knight has none, and the first change makes the file', async () => {
  const w = world()
  expect(await readKnight(w.$)).toEqual({ state: 'none' })
  expect(await changeKnight(w.$, add(3))).toEqual({ ...newKnight(NOW), essence: 3 })
  expect(await readKnight(w.$)).toEqual({ state: 'ok', knight: { ...newKnight(NOW), essence: 3 } })
  expect(w.names()).toEqual([FILE])
})

test('the folder is the one of the environment when that is an absolute path', async () => {
  const w = world()
  w.env.XDG_DATA_HOME = '/data'
  await changeKnight(w.$, add(1))
  expect(w.names()).toEqual(['/data/task-progress/knight.json'])
  w.env.XDG_DATA_HOME = 'data'
  await changeKnight(w.$, add(1))
  expect(w.names()).toEqual(['/data/task-progress/knight.json', FILE])
  const lost = world()
  lost.env = {}
  expect(await changeKnight(lost.$, add(1))).toBe(undefined)
  expect(lost.names()).toEqual([])
})

test('writers that run through each other lose nothing', async () => {
  const w = world()
  const answers = await Promise.all([1, 10, 100, 1000].map(n => changeKnight(w.$, add(n))))
  expect(answers.every(a => a !== undefined)).toBe(true)
  expect(essenceIn(w)).toBe(1111)
  expect(w.names()).toEqual([FILE, BACKUP].sort())
})

test('a reader never finds half a file while it is written', async () => {
  const w = world()
  w.put(FILE, saved(5))
  let isWriting = true
  const reading = (async () => {
    while (isWriting) expect((await readKnight(w.$)).state).toBe('ok')
  })()
  for (let i = 0; i < 5; i += 1) await changeKnight(w.$, add(1))
  isWriting = false
  await reading
  expect(w.changes.includes(`write ${FILE}`)).toBe(false)
})

test('a lock that another session holds is left alone, and nothing is written', async () => {
  const w = world()
  w.put(FILE, saved(5))
  w.put(LOCK, 'other', NOW)
  let isCalled = false
  const answer = await changeKnight(w.$, k => {
    isCalled = true

    return k
  })
  expect(answer).toBe(undefined)
  expect(isCalled).toBe(false)
  expect(w.text(LOCK)).toBe('other')
  expect(w.changes).toEqual([])
  expect(w.now - NOW).toBeLessThan(LOCK_STALE_MS)
})

test('a lock left by a session that died is taken over, with the file it left half done', async () => {
  const w = world()
  w.put(FILE, saved(5))
  w.put(LOCK, 'dead0session', NOW - LOCK_STALE_MS - 1)
  w.put(`${FILE}.dead0session.tmp`, '{"v":')
  expect((await changeKnight(w.$, add(1)))?.essence).toBe(6)
  expect(w.names()).toEqual([FILE])
})

test('two sessions that both see the same dead lock both write, one after the other', async () => {
  for (let yields = 0; yields < 90; yields += 1) {
    const w = world()
    w.put(FILE, saved(5))
    w.put(LOCK, 'dead', NOW - LOCK_STALE_MS - 1)
    // the removal of the second comes this much after its check: it may take away the lock the first one has just made
    let removals = 0
    w.betweenRemove = async () => {
      removals += 1
      if (removals === 1) for (let i = 0; i < yields; i += 1) await Promise.resolve()
    }
    const answers = await Promise.all([changeKnight(w.$, add(10)), changeKnight(w.$, add(100))])
    const landed = answers.flatMap((a, i) => (a === undefined ? [] : [i === 0 ? 10 : 100]))
    expect([yields, essenceIn(w)]).toEqual([yields, 5 + landed.reduce((a, b) => a + b, 0)])
    expect([yields, landed]).toEqual([yields, [10, 100]])
    expect(w.names()).toEqual([BACKUP, FILE])
  }
})

test('a session that lost its lock while it worked writes nothing and leaves the new lock', async () => {
  const w = world()
  w.put(FILE, saved(5))
  const answer = await changeKnight(w.$, k => {
    w.put(LOCK, 'other')

    return add(1)(k)
  })
  expect(answer).toBe(undefined)
  expect(essenceIn(w)).toBe(5)
  expect(w.names()).toEqual([FILE, LOCK].sort())
  expect(w.text(LOCK)).toBe('other')
})

test('a session that slept with the lock writes nothing', async () => {
  const w = world()
  w.put(FILE, saved(5))
  const answer = await changeKnight(w.$, k => {
    w.now += LOCK_STALE_MS

    return add(1)(k)
  })
  expect(answer).toBe(undefined)
  expect(essenceIn(w)).toBe(5)
  expect(w.names()).toEqual([FILE])
})

test('a file that is no knight is read twice and never written over', async () => {
  for (const text of ['', '{"v":1,', '{"v":2}', 'hello']) {
    const w = world()
    w.put(FILE, text)
    expect(await readKnight(w.$)).toEqual({ state: 'broken' })
    expect(await changeKnight(w.$, add(1))).toBe(undefined)
    expect(w.text(FILE)).toBe(text)
    expect(w.names()).toEqual([FILE])
  }
})

test('a file that was only half there is read the second time', async () => {
  const w = world()
  w.put(FILE, saved(9).slice(0, 20))
  let reads = 0
  w.before = (op, path) => {
    if (op === 'read' && path === FILE) reads += 1
    if (reads === 2) w.put(FILE, saved(9))
  }
  expect((await readKnight(w.$)).state).toBe('ok')
})

test('a file that may not be read is not taken for a missing one', async () => {
  const w = world()
  w.put(FILE, saved(9))
  w.before = (op, path) => {
    if (op === 'read' && path === FILE) throw new Error('$.fs.read failed: EACCES')
  }
  expect(await readKnight(w.$)).toEqual({ state: 'broken' })
  expect(await changeKnight(w.$, add(1))).toBe(undefined)
  expect(essenceIn(w)).toBe(9)
})

test('a write that fails says so, once, and leaves the old file and no lock', async () => {
  for (const failing of ['write', 'rename'] as const) {
    const w = world()
    w.put(FILE, saved(5))
    w.before = (op, path) => {
      if (op === failing && path !== LOCK) throw new Error('ENOSPC')
    }
    expect(await changeKnight(w.$, add(1))).toBe(undefined)
    expect(await changeKnight(w.$, add(1))).toBe(undefined)
    expect(essenceIn(w)).toBe(5)
    expect(w.names()).toEqual([FILE])
    expect(w.logs).toHaveLength(1)
    expect(w.logs[0]).toContain('ENOSPC')
  }
})

test('a lock file that is held for a moment is tried again, a full disk is not waited for', async () => {
  const w = world()
  let refusals = 2
  w.before = (op, path) => {
    if (op === 'write' && path === LOCK && refusals > 0) {
      refusals -= 1
      throw new Error('$.fs.write failed: EBUSY')
    }
  }
  expect((await changeKnight(w.$, add(1)))?.essence).toBe(1)
  const full = world()
  full.before = op => {
    if (op === 'write') throw new Error('$.fs.write failed: ENOSPC')
  }
  expect(await changeKnight(full.$, add(1))).toBe(undefined)
  expect(full.now).toBe(NOW)
  expect(full.logs).toHaveLength(1)
})

test('what fails after the write landed does not undo it', async () => {
  const w = world()
  w.put(FILE, saved(15))
  w.before = (op, path) => {
    if (op === 'remove' || path === BACKUP) throw new Error('EBUSY')
  }
  expect((await changeKnight(w.$, add(1)))?.essence).toBe(16)
  expect(essenceIn(w)).toBe(16)
})

test('a change that throws, or that makes no knight, reaches nobody', async () => {
  const w = world()
  w.put(FILE, saved(5))
  expect(await changeKnight(w.$, () => { throw new Error('no') })).toBe(undefined)
  expect(await changeKnight(w.$, k => ({ ...k, essence: Number.NaN }))).toBe(undefined)
  expect(essenceIn(w)).toBe(5)
  expect(w.names()).toEqual([FILE])
})

test('a change that changes nothing writes nothing', async () => {
  const w = world()
  w.put(FILE, saved(5))
  expect((await changeKnight(w.$, k => k))?.essence).toBe(5)
  expect(w.changes.every(c => c.endsWith(LOCK))).toBe(true)
})

test('the file as it was before a new level is kept beside it', async () => {
  const w = world()
  w.put(FILE, saved(14))
  await changeKnight(w.$, add(1))
  expect(w.text(BACKUP)).toBe(undefined)
  const last = w.text(FILE)
  await changeKnight(w.$, add(1))
  expect(w.text(BACKUP)).toBe(last)
  expect(levelOf(essenceIn(w))).toBe(2)
})

test('each change gets a seed of its own', async () => {
  const w = world()
  const seeds: number[] = []
  for (let i = 0; i < 3; i += 1) await changeKnight(w.$, (k, seed, now) => {
    seeds.push(seed)
    expect(now).toBe(w.now)

    return applyDeeds(k, [{ kind: 'prompt' }], seed, now)
  })
  expect(new Set(seeds).size).toBe(3)
  expect(seeds.every(s => Number.isInteger(s) && s >= 0)).toBe(true)
})

test('the copy of a knight further on is not replaced by one that starts anew', async () => {
  const w = world()
  const far = saved(6960)
  w.put(BACKUP, far)
  w.put(FILE, saved(15))
  await changeKnight(w.$, add(3))
  expect(essenceIn(w)).toBe(18)
  expect(w.text(BACKUP)).toBe(far)
})
