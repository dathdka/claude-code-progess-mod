import { atom, read } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import type { Item, Knight } from '../types'
import { KNIGHT_UNREADABLE, closeDeeds, editKnight, flushDeeds, isCommit, isMerge, noteAgentEnd, noteCall, noteDeed, noteDone, notePrompt, refreshKnight, resetDeeds } from './deeds'
import { fakeEngine } from './fakeengine'
import type { FakeEngine } from './fakeengine'
import { newKnight } from './knight'
import { changeKnight } from './knightstore'
import { resetWatchState } from './watch'

const NOW = 1_700_000_000_000
/** Longer than the second look at a file that is no knight. */
const SOON = 500
const FILE = '/home/me/.local/share/task-progress/knight.json'
const LOCK = '/home/me/.local/share/task-progress/knight.lock'
const PASSED = { result: { stdout: 'Tests:       3 passed, 3 total', stderr: '' } }
const FAILED = { result: { stdout: 'Tests:       1 failed, 2 passed, 3 total', stderr: '' } }
const DONE = { result: { stdout: '', stderr: '' } }
const knightAtom = atom({ plugin: 'task-progress', key: 'knight' } as const, null as Knight | null)
const problemAtom = atom({ plugin: 'task-progress', key: 'knightProblem' } as const, '')

const world = (): FakeEngine => {
  resetWatchState()
  resetDeeds()

  return fakeEngine(NOW)
}
const saved = (w: FakeEngine): Knight => JSON.parse(w.text(FILE) ?? JSON.stringify(newKnight(NOW)))
/** The essence in the file once everything noted so far is written. */
const essence = async (w: FakeEngine): Promise<number> => {
  await flushDeeds(w.$)

  return saved(w).essence
}
const edit = (w: FakeEngine, path = '/work/a.ts', ran: object = {}, more: object = {}) => noteCall(w.$, { tool: 'Edit', file_path: path, ...more }, ran)
const bash = (w: FakeEngine, command: string, ran: object = DONE) => noteCall(w.$, { tool: 'Bash', command }, ran)
/** `+a -b` is a list with a done and b not. */
const listOf = (text: string, parent?: string): Item[] => text.split(' ').filter(t => t !== '').map((t, i) => ({ id: String(i), label: t.slice(1), status: t.startsWith('+') ? 'completed' : 'pending', ...(parent === undefined ? {} : { parent }) }))
const list = (w: FakeEngine, text: string, parent?: string) => noteDone(w.$, listOf(text, parent))

test('a git commit is told from what only speaks of one', async () => {
  for (const command of ['git commit -m x', 'cd /w && git -C /w -c user.name=a commit -am y', 'git -C "/a b" commit', 'GIT_AUTHOR_NAME="a b" X=1 git commit', 'if true; then git commit; fi', '(git commit)', 'git add . ; git --no-pager commit', "git commit -F - <<'EOF'\nfeat: x\nEOF", 'cat <<EOF > a\nx\nEOF\ngit commit -m y', 'cat <<< EOF\ngit commit']) expect([command, isCommit(command, '')]).toEqual([command, true])
  for (const command of ['git commit-tree abc', 'echo "git commit"', 'git log --grep commit', 'git show commit', 'cat <<EOF > notes\ngit commit -m x\nEOF', 'digit commit', 'git status', '']) expect([command, isCommit(command, '')]).toEqual([command, false])
})

test('a merge is told from what only looks at a request', async () => {
  for (const command of ['gh pr merge 12 --squash', 'cd /w && glab mr merge 3 -y', 'GH_TOKEN="$T" gh pr merge']) expect([command, isMerge(command)]).toEqual([command, true])
  for (const command of ['gh pr view 12', 'echo "gh pr merge"', 'gh pr merge-queue', 'gh pr list --search merge', 'glab pr merge', 'cat <<EOF\ngh pr merge 1\nEOF']) expect([command, isMerge(command)]).toEqual([command, false])
})

test('a hostile command is told fast', async () => {
  for (const command of ['A="b" '.repeat(3000), `git ${'-C '.repeat(3000)}x`, `git ${'-c "a" '.repeat(3000)}x`, '<<A\n'.repeat(5000), `git${' '.repeat(5000)}x`, "A='".repeat(3000), ';A=b'.repeat(5000), ';A="b'.repeat(3000), '\nA=b '.repeat(3000)]) {
    const start = performance.now()
    isCommit(command, '')
    isMerge(command)
    expect(performance.now() - start).toBeLessThan(200)
  }
})

test('a prompt of the person counts, one of a machine does not', async () => {
  const w = world()
  notePrompt(w.$, true)
  notePrompt(w.$, false)
  expect(await essence(w)).toBe(1)
})

test('a file counts once between two prompts of the person, also when a subagent edits it', async () => {
  const w = world()
  await edit(w)
  await edit(w, '/work/a.ts', {}, { agentId: 'a1' })
  await edit(w, '/work/b.ts', {}, { agentId: 'a1' })
  await noteCall(w.$, { tool: 'NotebookEdit', notebook_path: '/work/c.ipynb' }, {})
  await noteCall(w.$, { tool: 'Read', file_path: '/work/d.ts' }, {})
  expect(await essence(w)).toBe(3)
  notePrompt(w.$, false)
  await edit(w)
  expect(await essence(w)).toBe(3)
  notePrompt(w.$, true)
  await edit(w)
  expect(await essence(w)).toBe(5)
  expect(saved(w).schools).toEqual({ ash: 4, judge: 0, warden: 0 })
})

test('a call that failed, was denied, or still runs counts nothing', async () => {
  const w = world()
  for (const ran of [{ isError: true, text: 'Exit code 1' }, { deny: 'no' }]) {
    await edit(w, '/work/a.ts', ran)
    await bash(w, 'git commit -m x', ran)
    await bash(w, 'gh pr merge 1', ran)
  }
  await bash(w, 'git commit -m x', { result: { stdout: '', stderr: '', backgroundTaskId: 'b1' } })
  await bash(w, 'git commit -m x', { result: { stdout: '', stderr: '', interrupted: true } })
  await noteCall(w.$, { tool: 'Bash' }, DONE)
  await noteCall(w.$, { tool: 'Edit', file_path: 7 }, {})
  expect(await essence(w)).toBe(0)
  // the failed edit does not use up the file
  await edit(w)
  expect(await essence(w)).toBe(1)
})

test('a commit counts each time, a merge once for its command', async () => {
  const w = world()
  await bash(w, 'git commit -m x')
  await bash(w, 'git commit -m x')
  expect(await essence(w)).toBe(10)
  await bash(w, 'gh pr merge 12')
  await bash(w, ' gh pr merge 12 ')
  expect(await essence(w)).toBe(25)
  await bash(w, 'gh pr merge 13')
  expect(await essence(w)).toBe(40)
})

test('a passed test counts only after an edit, and then once', async () => {
  const w = world()
  await bash(w, 'npx jest', PASSED)
  expect(await essence(w)).toBe(0)
  await edit(w)
  await bash(w, 'npx jest', FAILED)
  expect(await essence(w)).toBe(1)
  await bash(w, 'npx jest', PASSED)
  await bash(w, 'npx jest', PASSED)
  expect(await essence(w)).toBe(4)
  // the same file again is no new deed, but there is something new to test
  await edit(w)
  await bash(w, 'npx jest', PASSED)
  expect(await essence(w)).toBe(7)
  expect(saved(w).schools.judge).toBe(6)
})

test('each subagent that ended well counts once', async () => {
  const w = world()
  noteAgentEnd(w.$, { agentId: 'a1', reason: 'answer' })
  noteAgentEnd(w.$, { agentId: 'a1', reason: 'answer' })
  noteAgentEnd(w.$, { agentId: 'a2', reason: 'aborted' })
  noteAgentEnd(w.$, { reason: 'answer' })
  expect(await essence(w)).toBe(3)
  noteAgentEnd(w.$, { agentId: 'a2', reason: 'answer' })
  expect(await essence(w)).toBe(6)
  expect(saved(w).schools.warden).toBe(6)
})

test('a task counts when it is done, the first list and a list of old tasks do not', async () => {
  const w = world()
  await list(w, '')
  await list(w, '+a -b -c')
  expect(await essence(w)).toBe(0)
  await list(w, '+a +b -c')
  await list(w, '+a +b -c')
  expect(await essence(w)).toBe(2)
  // finished ones that were never seen open are old
  await list(w, '+a +b -c +d +e')
  expect(await essence(w)).toBe(2)
  await list(w, '+a +b -c -f -g -h')
  await list(w, '+a +b +c +f +g +h')
  expect(await essence(w)).toBe(2)
  await list(w, '-i -j -k')
  await list(w, '+i +j +k')
  expect(await essence(w)).toBe(8)
})

test('a list replaced by another and put back pays nothing twice', async () => {
  const w = world()
  await list(w, '-a -b')
  await list(w, '+a +b')
  expect(await essence(w)).toBe(4)
  await list(w, '-x -y')
  await list(w, '')
  await list(w, '+a +b')
  await list(w, '-a -b')
  await list(w, '+a +b')
  expect(await essence(w)).toBe(4)
})

test('the same name in two phases is two tasks, twice in one list it is one', async () => {
  const w = world()
  await noteDone(w.$, [...listOf('-t', 'A'), ...listOf('-t', 'B'), ...listOf('-t', 'B')])
  await noteDone(w.$, [...listOf('+t', 'A'), ...listOf('+t', 'B'), ...listOf('+t', 'B')])
  expect(await essence(w)).toBe(4)
})

test('the next conversation counts its own tasks and edits, and gets what was not written', async () => {
  const w = world()
  await list(w, '-a')
  await list(w, '+a')
  await edit(w)
  w.put(LOCK, 'other')
  await closeDeeds(w.$)
  expect(w.text(FILE)).toBe(undefined)
  w.files.delete(LOCK)
  // its first list is old again, its file is new again
  await list(w, '+a -b')
  await edit(w)
  expect(await essence(w)).toBe(4)
})

test('the end of a conversation writes what came while a write was under way', async () => {
  const w = world()
  noteDeed(w.$, { kind: 'commit' })
  const first = flushDeeds(w.$)
  noteDeed(w.$, { kind: 'commit' })
  await closeDeeds(w.$)
  await first
  expect(saved(w).essence).toBe(10)
})

test('a write that failed keeps the deeds for the next one', async () => {
  const w = world()
  noteDeed(w.$, { kind: 'commit' })
  w.before = op => {
    if (op === 'rename') throw new Error('ENOSPC')
  }
  expect(await essence(w)).toBe(0)
  w.before = () => undefined
  expect(await essence(w)).toBe(5)
  expect(await essence(w)).toBe(5)
})

test('a lock that cannot be removed after the write does not pay twice', async () => {
  const w = world()
  noteDeed(w.$, { kind: 'commit' })
  w.before = (op, path) => {
    if (op === 'remove' && path === LOCK) throw new Error('EBUSY')
  }
  expect(await essence(w)).toBe(5)
  w.before = () => undefined
  w.now += 60_000
  expect(await essence(w)).toBe(5)
})

test('deeds that come while a write is under way stay, and two writes never run at once', async () => {
  const w = world()
  await flushDeeds(w.$)
  noteDeed(w.$, { kind: 'commit' })
  const [first, second] = [flushDeeds(w.$), flushDeeds(w.$)]
  noteDeed(w.$, { kind: 'agent' })
  await Promise.all([first, second])
  expect(saved(w).essence).toBe(5)
  expect(w.changes.filter(c => c === `rename ${FILE}`)).toHaveLength(1)
  expect(await essence(w)).toBe(8)
})

test('two sessions that write at once both get their deeds into the file', async () => {
  const w = world()
  for (let i = 0; i < 20; i += 1) noteDeed(w.$, { kind: 'commit' })
  const other = changeKnight(w.$, k => ({ ...k, essence: k.essence + 7 }))
  await Promise.all([flushDeeds(w.$), other])
  expect(saved(w).essence).toBe(107)
})

test('nothing to write touches no file', async () => {
  const w = world()
  await flushDeeds(w.$)
  expect(w.changes).toEqual([])
})

test('the pane gets the knight after each write, and one another session wrote at the next look', async () => {
  const w = world()
  await refreshKnight(w.$)
  expect(await read(w.$, knightAtom)).toBe(null)
  noteDeed(w.$, { kind: 'commit' })
  await flushDeeds(w.$)
  expect((await read(w.$, knightAtom))?.essence).toBe(5)
  await changeKnight(w.$, k => ({ ...k, essence: 9 }))
  await refreshKnight(w.$)
  expect((await read(w.$, knightAtom))?.essence).toBe(9)
  await editKnight(w.$, k => ({ ...k, essence: 11 }))
  expect((await read(w.$, knightAtom))?.essence).toBe(11)
})

test('a look that began before a write does not bring the older knight back', async () => {
  const w = world()
  w.put(FILE, JSON.stringify(newKnight(NOW)))
  noteDeed(w.$, { kind: 'commit' })
  // the text of the look arrives only after the whole write
  w.afterRead = async () => {
    w.afterRead = () => undefined
    await flushDeeds(w.$)
  }
  await refreshKnight(w.$)
  expect(saved(w).essence).toBe(5)
  expect((await read(w.$, knightAtom))?.essence).toBe(5)
})

test('a file that is no knight is told, keeps the deeds, and is well again once repaired', async () => {
  const w = world()
  w.put(FILE, 'broken')
  noteDeed(w.$, { kind: 'commit' })
  await flushDeeds(w.$)
  expect(w.text(FILE)).toBe('broken')
  await w.$.clock.sleep(SOON)
  expect(await read(w.$, problemAtom)).toBe(KNIGHT_UNREADABLE)
  w.put(FILE, JSON.stringify(newKnight(NOW)))
  await flushDeeds(w.$)
  expect(saved(w).essence).toBe(5)
  expect(await read(w.$, problemAtom)).toBe('')
})

test('a commit whose exit code is lost counts by what git says', () => {
  const said = '[main 1a2b3c4] feat: x\n 1 file changed'
  for (const [command, output, isMade] of [
    ['git commit -m x 2>&1 | tail -3', said, true],
    ['git commit -m x 2>&1 | tail -3', 'husky - pre-commit hook failed', false],
    ['git commit -m x; git status', 'nothing to commit, working tree clean', false],
    ['git commit -q -m x; git log -1', 'abc', true],
    ['git commit -m x 2>&1 | tail -1', ' 1 file changed, 2 insertions(+)', true],
    ['git commit -qm x || true', 'fatal: bad', false],
    ['git add . && git commit -m x 2>&1 && git push', '', true],
    ['git commit --dry-run', '', false],
    ['if git commit -m x; then echo ok; fi', said, true],
    ['time git commit -m "a; b | c"', '', true],
    ['gh pr create --body "steps:\ngit commit -m x"', '', false],
  ] as const) expect([command, isCommit(command, output)]).toEqual([command, isMade])
})

test('a merge that is only planned, read about or quoted counts nothing', () => {
  for (const command of ['gh pr merge --help', 'gh pr merge 12 --auto', 'glab mr merge 3 --auto-merge', 'gh pr create --body "steps:\ngh pr merge 12"']) expect([command, isMerge(command)]).toEqual([command, false])
  expect(isMerge('gh -R a/b pr merge 3')).toBe(true)
  expect(isMerge('gh pr merge 3 2>&1 | tail -3', 'X Pull request #3 is not mergeable')).toBe(false)
  expect(isMerge('gh pr merge 3 2>&1 | tail -3', 'Merged pull request #3')).toBe(true)
})

test('what waits outlives a reload of the mod and is paid once', async () => {
  const w = world()
  await flushDeeds(w.$)
  noteDeed(w.$, { kind: 'commit' })
  await w.$.clock.sleep(1)
  resetDeeds()
  noteDeed(w.$, { kind: 'agent' })
  expect(await essence(w)).toBe(8)
  resetDeeds()
  expect(await essence(w)).toBe(8)
})

test('the end of a conversation asks once for a file that others hold', async () => {
  const w = world()
  w.put(LOCK, 'other')
  noteDeed(w.$, { kind: 'commit' })
  const start = w.now
  const first = flushDeeds(w.$)
  await closeDeeds(w.$)
  await first
  expect(w.now - start).toBeLessThan(1000)
})
