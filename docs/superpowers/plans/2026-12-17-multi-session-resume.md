# Multi-session resume band Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AbovePrompt band in every session showing which other sessions (of both Claude accounts) wait for the user, and a resume card for this session after 5 minutes idle.

**Architecture:** Each session already publishes a small JSON record and polls the session registry every 3 s. This plan (1) splits `register.tsx`, (2) reads the registries and records of every configured account directory, (3) adds optional resume fields to the record, filled by `prompt.submit`, `turn.complete`, `turn.abort`, `classic.PermissionRequest` and the progress tool's new `next` argument, and (4) draws one band from pure helpers.

**Tech Stack:** Claude Code mod engine 2.1.351 (TypeScript/TSX hooks module), `claude-code/testing`.

**Spec:** `docs/superpowers/specs/2026-12-17-multi-session-resume-design.md`

## Global Constraints

- Repo `~/claude-mods/task-progress`, branch `main`. **Never commit or push unless the user asks** (no commit steps below).
- Every file ≤ 800 lines; functions ≤ 50 lines; no `console.log`.
- Record stays `v: 1`; new fields are optional and written only when non-empty / non-zero.
- Text limits: `lastPrompt`, `reply`, `next` ≤ 80 characters (`TEXT_MAX = 80`).
- Default accounts: `~/.claude=A,~/.claude-b=B`. Resume card after `resumeAfterMinutes` (default 5, 1–120).
- Band: at most 4 lines; below 60 columns the card is one line.
- UI words are Vietnamese: `chờ bạn`, `quyền`, `trả lời`, `Bạn hỏi`, `Claude`, `Tiếp theo`, `trước`, `chờ duyệt`.
- Notification/side-effect paths never throw into the turn: every new hook has `.catch((_$, e, next) => next(e))` or an internal try/catch, and logs through `logOnce`.
- State atoms never hold `undefined` (engine refuses it): use `''`, `0`, `false`.
- Only one `tool.call` hook without a matcher may exist (the one in `register.tsx`).
- Verification commands, run from the repo root: `claude plugin test .` (baseline 262 pass), `claude plugin validate .` (`Validation passed with warnings`), and the type-check `tsc -p /tmp/task-progress-tsconfig.json` (no output = clean). Create that tsconfig once exactly as `docs/superpowers/plans/2026-10-15-citadel-scene-p1.md` lines 28-44 do (it points at the `claude-code.d.ts` the plugin-authoring skill writes under `/tmp/claude-*/bundled-skills`); run the type-check at the end of every task.
- Do not run tests in parallel processes (the laptop lags): one `claude plugin test .` at a time.

## Review Focus

1. **A permission flag that never clears, or clears too early** (user denies, presses Esc, the tool throws; or a parallel call of another tool ends while the dialog is open) → the other tabs show `quyền` forever, or lose it. Pinned by Task 6 tests: denied/thrown/allowed call clears, `turn.abort` and `prompt.submit` clear, a parallel `Read` ending does not clear a `Bash` ask.
2. **An old v0.11.0 reader or an old record** during rollout (two caches, open sessions keep old code) → rows must keep progress. Pinned by Task 3: a v1 record without new fields parses; a record with a bad new field keeps the record and drops the field; written record without resume equals the v0.11.0 shape exactly.
3. **`CLAUDE_CONFIG_DIR` not listed in `accounts`** (another machine, another dir) → the pane must still see its own account. Pinned by Task 2 (`withOwnDir`) and Task 4 (poll test with `/cfg`).
4. **Text from another session** containing newlines/escapes or very long → one band line must stay one line. Pinned by Task 5 (`waitingLine` with control chars and 500-char names) and Task 3 (`parseRecord` strips control chars of new fields).
5. **Narrow or tiny band** (`bodyColumns` 20–59, `hasSurvey`) → no wrapped/garbled rows; survey wins. Pinned by Task 7 tests.

---

### Task 1: Split `register.tsx` (no behaviour change)

**Files:**
- Create: `hooks/atoms.ts`, `hooks/pane.tsx`
- Modify: `hooks/register.tsx` (767 lines → about 590)

**Interfaces:**
- Consumes: nothing new.
- Produces: `hooks/atoms.ts` exports every atom now declared at `register.tsx:61-72` under the same names (`todos, startedAt, finishedAt, tasks, idleCalls, sessions, activity, repos, gauges, planAtom, roadmapAtom, viewAtom`). `hooks/pane.tsx` exports `PANE = 'task-progress'` and
  `renderPane($: EngineInterface, e: <the ui.render event for Pane>, deps: PaneDeps): Promise<…>` where
  `type PaneDeps = { appliedPlans: ($: EngineInterface) => Promise<TrackedPlan[]>; toggleView: ($: EngineInterface, target: 'plan' | 'roadmap') => Promise<void>; moveFocus: ($: EngineInterface, step: number) => Promise<void> }`.

- [ ] **Step 1: Record the baseline**

Run: `claude plugin test . 2>&1 | tail -3` → `262 pass`, `0 fail`.
Run: `grep -c "^test(" hooks/*.test.ts* | awk -F: '{s+=$2} END {print s}'` and note the number.

- [ ] **Step 2: Move the atoms**

Create `hooks/atoms.ts` with the imports the atoms need and lines 61-72 of `register.tsx` verbatim, each `const` prefixed with `export`:

```ts
import { atom } from 'claude-code'

import type { Activity, GaugeState, Item, PlanView, PlanState, Repo, RoadmapPhase, SessionRow } from '../types'
import { EMPTY_ACTIVITY } from './activity'

export const todos = atom({ plugin: 'task-progress', key: 'todos' } as const, [] as Item[])
// … the other 11 atoms, verbatim, each exported
```

Delete those lines from `register.tsx` and add `import { activity, finishedAt, gauges, idleCalls, planAtom, repos, roadmapAtom, sessions, startedAt, tasks, todos, viewAtom } from './atoms'`. Remove imports that become unused.

- [ ] **Step 3: Move the Pane render**

Cut the body of `on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => { … })` (`register.tsx:582` to the end of that hook) into `hooks/pane.tsx`:

```tsx
export const PANE = 'task-progress'
/** The focus header row besides the phase number and name: a space, a space, `[ ‹ ]`, a space and `[ › ]`. */
const FOCUS_ROW_FIXED = 1 + 1 + 5 + 1 + 5

export type PaneDeps = {
  appliedPlans: ($: EngineInterface) => Promise<TrackedPlan[]>
  toggleView: ($: EngineInterface, target: 'plan' | 'roadmap') => Promise<void>
  moveFocus: ($: EngineInterface, step: number) => Promise<void>
}

export async function renderPane($: EngineInterface, e: PaneEvent, deps: PaneDeps) {
  // the moved body, verbatim, with appliedPlans($) → deps.appliedPlans($),
  // toggleView(...) → deps.toggleView(...), moveFocus(...) → deps.moveFocus(...)
}
```

`PaneEvent` is the event type the hook receives; take it from the engine types (`Parameters` of the hook, or the `UiRenderInput` for `Pane` that `tsc` names on hover). Move the imports the body uses. In `register.tsx` the hook becomes:

```tsx
on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => renderPane($, e, { appliedPlans, toggleView, moveFocus }))
```

and `PANE` / `FOCUS_ROW_FIXED` are removed from `register.tsx` (`PANE` imported from `./pane`).

If `claude plugin validate .` refuses passing `$` into the `deps` functions (the engine's validator only lets `$` reach functions declared at a module's top level), move `appliedPlans`, `toggleView`, `moveFocus` and the module state they use (`seenPlans`, `planTexts`, … whatever they read) into `hooks/planstate.ts` as top-level exports with a `resetPlanState()` called from `register`, import them directly in `pane.tsx`, and drop `PaneDeps`.

- [ ] **Step 4: Verify nothing changed**

Run: `claude plugin test . 2>&1 | tail -3` → `262 pass`, `0 fail`.
Run: `claude plugin validate .` → `Validation passed with warnings`.
Run: `wc -l hooks/register.tsx hooks/pane.tsx hooks/atoms.ts` → `register.tsx` ≤ 600.
Run: `grep -c "^\s*on('" hooks/register.tsx` before and after the move must differ by 0 (the Pane hook stays registered in `register.tsx`).
Run: `ls hooks | grep -c '\.js$'` → `0`.

---

### Task 2: Accounts config

**Files:**
- Create: `hooks/accounts.ts`, `hooks/accounts.test.ts`
- Modify: `.claude-plugin/plugin.json` (`userConfig.accounts`)

**Interfaces:**
- Produces:
  - `type Account = { dir: string; label: string }`
  - `DEFAULT_ACCOUNTS = '~/.claude=A,~/.claude-b=B'`
  - `parseAccounts(config: string, home: string): { accounts: Account[]; skipped: string[] }`
  - `withOwnDir(accounts: readonly Account[], own: string): Account[]`
  - `labelOf(accounts: readonly Account[], dir: string): string`

- [ ] **Step 1: Write the failing tests** (`hooks/accounts.test.ts`)

```ts
import { expect, test } from 'claude-code/testing'

import { DEFAULT_ACCOUNTS, labelOf, parseAccounts, withOwnDir } from './accounts'

const HOME = '/home/me'

test('the default config gives the two accounts with ~ expanded', () => {
  expect(parseAccounts(DEFAULT_ACCOUNTS, HOME)).toEqual({
    accounts: [{ dir: '/home/me/.claude', label: 'A' }, { dir: '/home/me/.claude-b', label: 'B' }],
    skipped: [],
  })
})

test('spaces, a trailing slash and an empty entry are tolerated', () => {
  expect(parseAccounts(' /x/ = W , , ~/y=Z ', HOME).accounts).toEqual([{ dir: '/x', label: 'W' }, { dir: '/home/me/y', label: 'Z' }])
})

test('a malformed entry is skipped and named, the rest kept', () => {
  const parsed = parseAccounts('nolabel,relative=R,/ok=OK,/bad=toolong,/dup=D,/dup=E', HOME)
  expect(parsed.accounts).toEqual([{ dir: '/ok', label: 'OK' }, { dir: '/dup', label: 'D' }])
  expect(parsed.skipped).toEqual(['nolabel', 'relative=R', '/bad=toolong', '/dup=E'])
})

test('the own directory is added unlabelled when the config does not list it', () => {
  const accounts = [{ dir: '/home/me/.claude', label: 'A' }]
  expect(withOwnDir(accounts, '/cfg')).toEqual([...accounts, { dir: '/cfg', label: '' }])
  expect(withOwnDir(accounts, '/home/me/.claude/')).toEqual(accounts)
})

test('labelOf finds a directory with or without a trailing slash, else empty', () => {
  const accounts = [{ dir: '/home/me/.claude-b', label: 'B' }]
  expect(labelOf(accounts, '/home/me/.claude-b/')).toBe('B')
  expect(labelOf(accounts, '/elsewhere')).toBe('')
})
```

- [ ] **Step 2: Run to see it fail**

Run: `claude plugin test . 2>&1 | grep -E "accounts|fail" | head` → fails: module `./accounts` not found.

- [ ] **Step 3: Implement** (`hooks/accounts.ts`)

```ts
/** One Claude Code configuration directory whose sessions the pane shows, and the short label its rows carry. */
export type Account = { dir: string; label: string }

export const DEFAULT_ACCOUNTS = '~/.claude=A,~/.claude-b=B'
const LABEL = /^[A-Za-z0-9]{1,3}$/

const clean = (dir: string): string => (dir.length > 1 ? dir.replace(/\/+$/, '') : dir)

function expand(dir: string, home: string): string {
  if (dir === '~') return home
  if (dir.startsWith('~/')) return `${home}/${dir.slice(2)}`

  return dir
}

/** `dir=label` pairs separated by commas; a pair that is not an absolute dir and a 1–3 character label, or repeats a dir, is skipped. */
export function parseAccounts(config: string, home: string): { accounts: Account[]; skipped: string[] } {
  const accounts: Account[] = []
  const skipped: string[] = []
  for (const raw of config.split(',')) {
    const entry = raw.trim()
    if (entry === '') continue
    const at = entry.lastIndexOf('=')
    const dir = at < 0 ? '' : clean(expand(entry.slice(0, at).trim(), home))
    const label = at < 0 ? '' : entry.slice(at + 1).trim()
    if (!dir.startsWith('/') || !LABEL.test(label) || accounts.some(a => a.dir === dir)) {
      skipped.push(entry)
      continue
    }
    accounts.push({ dir, label })
  }

  return { accounts, skipped }
}

/** The session's own directory is always read, unlabelled when the config does not list it. */
export function withOwnDir(accounts: readonly Account[], own: string): Account[] {
  const dir = clean(own)

  return accounts.some(a => a.dir === dir) ? [...accounts] : [...accounts, { dir, label: '' }]
}

export function labelOf(accounts: readonly Account[], dir: string): string {
  const wanted = clean(dir)

  return accounts.find(a => a.dir === wanted)?.label ?? ''
}
```

Add to `.claude-plugin/plugin.json` `userConfig`:

```json
"accounts": {
  "type": "string",
  "title": "Claude accounts to show",
  "description": "Comma-separated dir=label pairs, e.g. ~/.claude=A,~/.claude-b=B. The session's own directory is always shown.",
  "default": "~/.claude=A,~/.claude-b=B"
},
"resumeAfterMinutes": {
  "type": "number",
  "title": "Show the resume card after (minutes idle)",
  "description": "The card above the prompt appears once this session has been idle this long (1-120).",
  "default": 5
}
```

- [ ] **Step 4: Run to see it pass**

Run: `claude plugin test . 2>&1 | tail -3` → `267 pass`, `0 fail`. Run: `claude plugin validate .` → passes.

---

### Task 3: Record — optional resume fields

**Files:**
- Modify: `hooks/share.ts`, `types/index.d.ts`, `hooks/sync.ts` (`publishProgress` signature)
- Test: `hooks/share.test.ts`

**Interfaces:**
- Consumes: `truncate` from `./style`.
- Produces:
  - in `types/index.d.ts`: `export type Resume = { lastPrompt: string; reply: string; next: string; asks: boolean; isAsking: boolean; askingTool: string; askingSince: number; lastTurnAt: number }` (`asks`: the last answer ends with a question; `askingTool`: the tool whose permission dialog is open) and `EMPTY_RESUME` is defined in `share.ts` (types files hold no values).
  - in `share.ts`: `TEXT_MAX = 80`; `EMPTY_RESUME: Resume`; `ProgressRecord` gains optional `lastPrompt?: string; reply?: string; next?: string; asks?: true; waiting?: 'permission'; waitingSince?: number; lastTurnAt?: number`; `progressRecord(sessionId, items, now, resume?: Resume)`; `parseRecord` keeps the new fields.
  - in `sync.ts`: `publishProgress($, items, resume?: Resume)`.

- [ ] **Step 1: Write the failing tests** (append to `hooks/share.test.ts`)

```ts
import { EMPTY_RESUME, TEXT_MAX, parseRecord, progressRecord } from './share'

const ITEMS = [{ id: '0', label: 'a', status: 'in_progress' as const }]

test('without resume the record keeps exactly the v0.11.0 shape', () => {
  expect(progressRecord('s', ITEMS, 5)).toEqual({ v: 1, sessionId: 's', done: 0, total: 1, current: 'a', updatedAt: 5 })
  expect(progressRecord('s', ITEMS, 5, EMPTY_RESUME)).toEqual({ v: 1, sessionId: 's', done: 0, total: 1, current: 'a', updatedAt: 5 })
})

test('resume fields are written only when set, permission as waiting', () => {
  const resume = { lastPrompt: 'fix it', reply: 'Done.', next: 'review', asks: true, isAsking: true, askingTool: 'Bash', askingSince: 7, lastTurnAt: 3 }
  expect(progressRecord('s', ITEMS, 5, resume)).toEqual({
    v: 1, sessionId: 's', done: 0, total: 1, current: 'a', updatedAt: 5,
    lastPrompt: 'fix it', reply: 'Done.', next: 'review', asks: true, waiting: 'permission', waitingSince: 7, lastTurnAt: 3,
  })
})

test('an old record parses with no resume fields', () => {
  const old = parseRecord(JSON.stringify({ v: 1, sessionId: 's', done: 1, total: 2, current: 'x', updatedAt: 9 }))
  expect(old).toEqual({ v: 1, sessionId: 's', done: 1, total: 2, current: 'x', updatedAt: 9 })
})

test('a bad resume field is dropped, the record and the good fields kept', () => {
  const parsed = parseRecord(JSON.stringify({
    v: 1, sessionId: 's', done: 1, total: 2, current: 'x', updatedAt: 9,
    lastPrompt: 42, reply: 'ok\u001b[2Jdone\nmore', waiting: 'answer', waitingSince: -1, lastTurnAt: 8, next: 'n'.repeat(500),
  }))
  expect(parsed?.lastPrompt).toBeUndefined()
  expect(parsed?.reply).toBe('ok [2Jdone more')
  expect(parsed?.waiting).toBeUndefined()
  expect(parsed?.waitingSince).toBeUndefined()
  expect(parsed?.lastTurnAt).toBe(8)
  expect(parsed?.next?.length).toBe(TEXT_MAX)
  expect(parsed?.done).toBe(1)
})
```

- [ ] **Step 2: Run to see it fail**

Run: `claude plugin test . 2>&1 | grep -E "share|fail" | head` → fails: `EMPTY_RESUME` / `TEXT_MAX` not exported.

- [ ] **Step 3: Implement**

In `types/index.d.ts` add the `Resume` type above, and add `resume: Resume` to the `'task-progress'` entry of `PluginState`.

In `hooks/share.ts`:

```ts
import type { Item, Resume } from '../types'

export const TEXT_MAX = 80
export const EMPTY_RESUME: Resume = { lastPrompt: '', reply: '', next: '', asks: false, isAsking: false, askingTool: '', askingSince: 0, lastTurnAt: 0 }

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
  lastTurnAt?: number
}

/** The resume fields a record carries: only those set, so a session with none writes the v0.11.0 shape. */
function resumeFields(r: Resume): Partial<ProgressRecord> {
  return {
    ...(r.lastPrompt === '' ? {} : { lastPrompt: truncate(r.lastPrompt, TEXT_MAX) }),
    ...(r.reply === '' ? {} : { reply: truncate(r.reply, TEXT_MAX) }),
    ...(r.next === '' ? {} : { next: truncate(r.next, TEXT_MAX) }),
    ...(r.asks ? { asks: true as const } : {}),
    ...(r.isAsking ? { waiting: 'permission' as const, waitingSince: r.askingSince } : {}),
    ...(r.lastTurnAt === 0 ? {} : { lastTurnAt: r.lastTurnAt }),
  }
}

export function progressRecord(sessionId: string, items: ReadonlyArray<Item>, now: number, resume: Resume = EMPTY_RESUME): ProgressRecord {
  const current = items.find(i => i.status === 'in_progress')?.label ?? ''

  return {
    v: RECORD_VERSION,
    sessionId,
    done: items.filter(i => i.status === 'completed').length,
    total: items.length,
    current: truncate(current, CURRENT_MAX),
    updatedAt: now,
    ...resumeFields(resume),
  }
}

const optionalText = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? truncate(plain(value), TEXT_MAX) : undefined

/** Each resume field is checked alone: a bad one is left out, the record kept. */
function parseResume(o: Record<string, unknown>): Partial<ProgressRecord> {
  const lastPrompt = optionalText(o.lastPrompt)
  const reply = optionalText(o.reply)
  const next = optionalText(o.next)
  const isAsking = o.waiting === 'permission' && isCount(o.waitingSince)

  return {
    ...(lastPrompt === undefined ? {} : { lastPrompt }),
    ...(reply === undefined ? {} : { reply }),
    ...(next === undefined ? {} : { next }),
    ...(o.asks === true ? { asks: true as const } : {}),
    ...(isAsking ? { waiting: 'permission' as const, waitingSince: o.waitingSince as number } : {}),
    ...(isCount(o.lastTurnAt) ? { lastTurnAt: o.lastTurnAt } : {}),
  }
}
```

and in `parseRecord` return `{ v: RECORD_VERSION, sessionId, done, total, current: truncate(plain(current), CURRENT_MAX), updatedAt, ...parseResume(o) }`. (`isCount`, `plain` are already defined above `parseRecord`; move `optionalText`/`parseResume` below them.)

In `hooks/sync.ts` change `publishProgress` to take `resume: Resume = EMPTY_RESUME` and pass it to `progressRecord(id, items, await $.clock.now(), resume)`.

- [ ] **Step 4: Run to see it pass**

Run: `claude plugin test . 2>&1 | tail -3` → `271 pass`, `0 fail` (the existing register test `a list change publishes … small file` must still pass unchanged: it pins Review Focus 2).

---

### Task 4: Read every account; rows carry account and wait kind

**Files:**
- Modify: `hooks/sync.ts` (`pollSessions`), `hooks/share.ts` (`RegistryEntry.account?`), `hooks/overview.ts` (`buildRows`, `stateOf`, `compare`, `describeRow`, `detailOf`), `types/index.d.ts` (`SessionRow`), `hooks/register.tsx` (`accounts` module variable, poll call), `hooks/overview.test.ts`, `hooks/register.test.ts`

**Interfaces:**
- Consumes: `Account`, `parseAccounts`, `withOwnDir`, `labelOf` (Task 2); `ProgressRecord.waiting/waitingSince` (Task 3).
- Produces:
  - `SessionRow` gains `account: string` (`''` when none), `waitKind: 'permission' | 'answer' | ''`, `waitSince: number`.
  - **Behaviour change (approved with the plan):** an idle session waits for an answer only when its last answer asks a question (`asks`) or its list has unfinished tasks (`total > 0`). An idle session with no list and no question is `other`, no longer `waiting` — in the pane rows, the busy→idle toast and the band alike.
  - `pollSessions($, accounts: readonly Account[]): Promise<SessionRow[] | undefined>`.
  - `RegistryEntry` gains `account?: string`.

- [ ] **Step 1: Write the failing tests**

In `hooks/overview.test.ts`, extend the `row()` fixture defaults with `account: '', waitKind: '', waitSince: 0`, then add:

```ts
test('a permission ask overrides a busy registry status and sorts by when it began', () => {
  const rows = buildRows('me', [
    entry({ sessionId: 'p', name: 'perm', status: 'busy', account: 'B' }),
    entry({ sessionId: 'i', name: 'idle', status: 'idle', statusSince: 50 }),
  ], [record({ sessionId: 'p', waiting: 'permission', waitingSince: 10 }), record({ sessionId: 'i', done: 1, total: 3 })])
  expect(rows.map(r => [r.name, r.state, r.waitKind, r.waitSince, r.account])).toEqual([
    ['perm', 'waiting', 'permission', 10, 'B'],
    ['idle', 'waiting', 'answer', 50, ''],
  ])
})

test('an idle session waits only for a question or unfinished tasks', () => {
  const states = buildRows('me', [
    entry({ sessionId: 'd', name: 'done', status: 'idle' }),
    entry({ sessionId: 'q', name: 'question', status: 'idle' }),
    entry({ sessionId: 'n', name: 'nolist', status: 'idle' }),
    entry({ sessionId: 'x', name: 'nomod', status: 'idle' }),
  ], [
    record({ sessionId: 'd', done: 3, total: 3 }),
    record({ sessionId: 'q', done: 3, total: 3, asks: true }),
    record({ sessionId: 'n', done: 0, total: 0 }),
  ]).map(r => [r.name, r.state, r.waitKind])
  expect(states).toEqual([
    ['question', 'waiting', 'answer'],
    ['done', 'other', ''],
    ['nolist', 'other', ''],
    ['nomod', 'other', ''],
  ])
})

test('a row shows its account label and says chờ duyệt for a permission ask', () => {
  const text = describeRow(row({ name: 'alpha', account: 'B', state: 'waiting', waitKind: 'permission', waitSince: 0, statusSince: 0 }), 0)
  expect(text.name).toBe('B·alpha')
  expect(text.detail).toBe('chờ duyệt')
})
```

In `hooks/register.test.ts` add (next to the other overview tests):

```ts
test('the pane shows the sessions of the second account and of an unlisted own directory', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  on('ui.status', () => ({ value: undefined }))
  const disk = mockDisk(on, { HOME, CLAUDE_CONFIG_DIR: '/cfg' })
  disk.put('/cfg/sessions/1.json', registryFile({ pid: 1, sessionId: SELF, name: 'me' }))
  disk.put('/cfg/sessions/4.json', registryFile({ pid: 4, sessionId: 'c-4', name: 'gamma', status: 'busy' }))
  disk.put(`${HOME}/.claude-b/sessions/5.json`, registryFile({ pid: 5, sessionId: 'd-5', name: 'delta', status: 'idle', statusUpdatedAt: NOW - 2 * MIN }))
  await boot($)
  const ui = await mountOverview($)
  await clock.settle()

  expect(await ui.find({ type: 'Text', text: /gamma/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /B·delta/ })).toBeDefined()
  await ui.unmount()
})
```

- [ ] **Step 2: Run to see it fail**

Run: `claude plugin test . 2>&1 | grep -E "fail|✗" | head` → the four new tests fail (unknown fields, `B·delta` not found).

- [ ] **Step 3: Implement**

`types/index.d.ts` — `SessionRow` adds:

```ts
  /** The account label (`A`, `B`, …), empty when the directory has none. */
  account: string
  /** Why a waiting row waits: a permission dialog, or an idle session with work left. Empty when not waiting. */
  waitKind: 'permission' | 'answer' | ''
  /** Since when it waits, ms since epoch; 0 when unknown or not waiting. */
  waitSince: number
```

`hooks/overview.ts`:

```ts
function stateOf(status: string, done: number, total: number, isAsking: boolean, asks: boolean): SessionState {
  if (isAsking) return 'waiting'
  if (status === 'busy') return 'busy'
  if (status === 'idle') return asks || (total > 0 && !isFinished(done, total)) ? 'waiting' : 'other'

  return 'other'
}

function compare(a: SessionRow, b: SessionRow): number {
  if (a.state !== b.state) return RANK[a.state] - RANK[b.state]
  if (a.state === 'waiting') return a.waitSince - b.waitSince
  if (a.state === 'busy') return b.startedAt - a.startedAt

  return a.name.localeCompare(b.name)
}
```

In `buildRows`' map: `const isAsking = r?.waiting === 'permission'`; `const state = stateOf(e.status, done, total, isAsking, r?.asks === true)`; add to the row
`account: e.account ?? ''`, `waitKind: isAsking ? 'permission' : state === 'waiting' ? 'answer' : ''`, `waitSince: isAsking ? (r?.waitingSince ?? e.statusSince) : state === 'waiting' ? e.statusSince : 0`.

`detailOf`: first line becomes `const since = row.state === 'waiting' ? row.waitSince : row.statusSince; const age = since > 0 ? \` ${formatDuration(now - since)}\` : ''`, and the waiting branch `if (row.state === 'waiting') return row.waitKind === 'permission' ? \`chờ duyệt${age}\` : \`chờ bạn${age}\``.
`describeRow`: `name: row.account === '' ? row.name : \`${row.account}·${row.name}\``.

`hooks/share.ts`: `RegistryEntry` gets `account?: string` (parseRegistry unchanged).

`hooks/sync.ts`: `MAX_SESSIONS = 30`; split the body of `pollSessions` into

```ts
/** One account directory: its registry entries (labelled) and the records of its live sessions; orphans removed only when `isOwn`. */
async function readAccount($: EngineInterface, account: Account, isOwn: boolean, now: number): Promise<{ entries: RegistryEntry[]; records: ProgressRecord[] }> {
  // the current body of pollSessions from `const entries` to the end of the records loop, with
  // root → account.dir, each pushed entry → { ...entry, account: account.label },
  // and the removal condition prefixed with `isOwn &&`
}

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
```

Note `removeRecord` already targets the own directory, which is why removal is limited to `isOwn`.

`hooks/register.tsx`: add `let accounts: readonly Account[] = []`; in `register(on, options)` keep the raw string `accountsConfig = typeof options.accounts === 'string' ? options.accounts : DEFAULT_ACCOUNTS`; in `session.start`, before the first `refreshSessions`, do

```ts
const parsed = parseAccounts(accountsConfig, (await $.env.get('HOME')) ?? '')
accounts = parsed.accounts
if (parsed.skipped.length > 0) await logOnce($, 'accounts entries skipped', new Error(parsed.skipped.join(', ')))
```

and `pollSessions($)` → `pollSessions($, accounts)`.

- [ ] **Step 4: Run to see it pass**

Run: `claude plugin test . 2>&1 | tail -3` → `275 pass`, `0 fail`. If an older overview/register test now fails only because rows gained fields (e.g. a `toEqual` on a whole row), update that fixture's expected object with the three new fields. If an older test fails because it expected an idle session **without a task list or with every task done** to be `waiting` (row mark, `chờ bạn`, toast, wait sound), that is the approved behaviour change: give that session an unfinished list or `asks: true` in its fixture so the test keeps checking what it was written for, and list each such test in the task report. Do not change what any other test asserts.
Run: `claude plugin validate .` → passes.

---

### Task 5: Waiting line and resume card (pure)

**Files:**
- Create: `hooks/resume.ts`, `hooks/resume.test.ts`

**Interfaces:**
- Consumes: `SessionRow` (Task 4), `Resume` (Task 3), `formatDuration` from `./progress`, `truncate` from `./style`, `TEXT_MAX` from `./share`.
- Produces:
  - `firstLine(text: string): string` — first non-empty line, control chars → space, trimmed, ≤ `TEXT_MAX`.
  - `firstSentence(text: string): string` — `firstLine`, then cut after the first `. `, `! `, `? ` or `。` (keeping the mark), ≤ `TEXT_MAX`.
  - `endsWithQuestion(text: string): boolean` — the last non-empty line, trimmed, ends with `?` or `？`.
  - `waitingLine(rows: readonly SessionRow[], now: number, width: number): string` — `''` when no row waits.
  - `cardLines(r: Resume, now: number, width: number, afterMs: number): string[]` — `[]` when hidden.
  - `NARROW = 60`.

- [ ] **Step 1: Write the failing tests** (`hooks/resume.test.ts`)

```ts
import { expect, test } from 'claude-code/testing'

import type { Resume, SessionRow } from '../types'
import { cardLines, endsWithQuestion, firstLine, firstSentence, waitingLine } from './resume'

const MIN = 60_000
const row = (over: Partial<SessionRow>): SessionRow => ({
  sessionId: 'a', name: 'alpha', status: 'idle', state: 'waiting', statusSince: 0, startedAt: 0, hasProgress: true,
  done: 0, total: 1, current: '', account: '', waitKind: 'answer', waitSince: 0, ...over,
})
const resume = (over: Partial<Resume>): Resume => ({
  lastPrompt: 'kiểm lại MR', reply: 'Đã sửa.', next: 'chờ lead', asks: false, isAsking: false, askingTool: '', askingSince: 0, lastTurnAt: 0, ...over,
})

test('a question is read from the last non-empty line of the answer', () => {
  expect(endsWithQuestion('Đã sửa.\n\nChọn A hay B?\n')).toBe(true)
  expect(endsWithQuestion('Bạn muốn gì？')).toBe(true)
  expect(endsWithQuestion('Có nên? Đã làm xong.')).toBe(false)
  expect(endsWithQuestion('')).toBe(false)
})

test('firstLine and firstSentence keep one short line', () => {
  expect(firstLine('\n\n  hello\u001b[31m\nworld')).toBe('hello [31m')
  expect(firstSentence('Đã sửa token-first. Sau đó push.')).toBe('Đã sửa token-first.')
  expect(firstSentence('x'.repeat(300)).length).toBe(80)
})

test('the waiting line lists waiting rows longest first with account, kind and age', () => {
  const line = waitingLine([
    row({ name: 'docs-21', account: 'B', waitKind: 'answer', waitSince: -12 * MIN }),
    row({ name: 'build-api', account: 'B', waitKind: 'permission', waitSince: -15 * MIN }),
    row({ name: 'busy', state: 'busy', waitKind: '' }),
  ], 0, 120)
  expect(line).toBe('◆ chờ bạn: B·build-api (quyền, 15m) · B·docs-21 (trả lời, 12m)')
})

test('what does not fit becomes +N, and no waiting row gives an empty line', () => {
  const rows = [1, 2, 3, 4].map(i => row({ sessionId: String(i), name: `session-${i}`, waitSince: -i * MIN }))
  // each item is 23 cells and the prefix 11: two items and ' +2' fill 63 exactly
  const line = waitingLine(rows, 0, 63)
  expect(line.length <= 63).toBe(true)
  expect(line.endsWith(' +2')).toBe(true)
  expect(waitingLine([row({ state: 'busy', waitKind: '' })], 0, 120)).toBe('')
})

test('one very long name is cut to the width, never wrapped', () => {
  const line = waitingLine([row({ name: 'n'.repeat(500) })], 0, 40)
  expect(line.length).toBe(40)
  expect(line.includes('\n')).toBe(false)
})

test('the card appears after the idle delay and not before', () => {
  expect(cardLines(resume({ lastTurnAt: 1 }), 1 + 5 * MIN - 1, 100, 5 * MIN)).toEqual([])
  expect(cardLines(resume({ lastTurnAt: 1 }), 1 + 18 * MIN, 100, 5 * MIN)).toEqual([
    '↩ Bạn hỏi: "kiểm lại MR" · 18m trước',
    '  Claude: "Đã sửa."',
    '  Tiếp theo: chờ lead',
  ])
})

test('no turn yet, a running turn or no prompt hides the card; empty fields drop their line', () => {
  expect(cardLines(resume({ lastTurnAt: 0 }), 99 * MIN, 100, 5 * MIN)).toEqual([])
  expect(cardLines(resume({ lastPrompt: '', lastTurnAt: 1 }), 99 * MIN, 100, 5 * MIN)).toEqual([])
  expect(cardLines(resume({ next: '', reply: '', lastTurnAt: 1 }), 1 + 6 * MIN, 100, 5 * MIN)).toEqual(['↩ Bạn hỏi: "kiểm lại MR" · 6m trước'])
})

test('below 60 columns the card is its first line, cut to the width', () => {
  const lines = cardLines(resume({ lastPrompt: 'p'.repeat(80), lastTurnAt: 1 }), 1 + 6 * MIN, 30, 5 * MIN)
  expect(lines.length).toBe(1)
  expect(lines[0]?.length).toBe(30)
})
```

- [ ] **Step 2: Run to see it fail**

Run: `claude plugin test . 2>&1 | grep -E "resume|fail" | head` → module `./resume` not found.

- [ ] **Step 3: Implement** (`hooks/resume.ts`)

```ts
import type { Resume, SessionRow } from '../types'
import { formatDuration } from './progress'
import { TEXT_MAX } from './share'
import { truncate } from './style'

export const NARROW = 60
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g
const SENTENCE_END = /^(.*?[.!?。])(\s|$)/
const PREFIX = '◆ chờ bạn: '
const SEPARATOR = ' · '
const KIND = { permission: 'quyền', answer: 'trả lời' } as const

export function firstLine(text: string): string {
  const line = text.split('\n').map(l => l.replace(CONTROL, ' ').trim()).find(l => l !== '') ?? ''

  return truncate(line, TEXT_MAX)
}

/** Whether the answer ends by asking the person something: its last non-empty line ends with a question mark. */
export function endsWithQuestion(text: string): boolean {
  const last = text.split('\n').map(l => l.trim()).filter(l => l !== '').at(-1) ?? ''

  return last.endsWith('?') || last.endsWith('？')
}

export function firstSentence(text: string): string {
  const line = firstLine(text)
  const match = SENTENCE_END.exec(line)

  return match?.[1] ?? line
}

function item(row: SessionRow, now: number): string {
  const name = row.account === '' ? row.name : `${row.account}·${row.name}`
  const kind = row.waitKind === 'permission' ? KIND.permission : KIND.answer
  const age = row.waitSince > 0 || row.waitSince < 0 ? `, ${formatDuration(now - row.waitSince)}` : ''

  return `${name} (${kind}${age})`
}

/** The other sessions that wait for the person, longest first, cut to one line with `+N` for the rest. */
export function waitingLine(rows: readonly SessionRow[], now: number, width: number): string {
  const waiting = rows.filter(r => r.state === 'waiting').sort((a, b) => a.waitSince - b.waitSince)
  if (waiting.length === 0) return ''
  let line = PREFIX
  for (const [i, row] of waiting.entries()) {
    const rest = waiting.length - i - 1
    const piece = `${i === 0 ? '' : SEPARATOR}${item(row, now)}`
    const tail = rest > 0 ? ` +${rest}` : ''
    if (i > 0 && (line + piece + tail).length > width) return truncate(`${line} +${waiting.length - i}`, width)
    line += piece
  }

  return truncate(line, width)
}

/** This session's resume card: shown once it has been idle `afterMs` since its last turn; one line below `NARROW` columns. */
export function cardLines(r: Resume, now: number, width: number, afterMs: number): string[] {
  if (r.lastTurnAt === 0 || r.lastPrompt === '' || now - r.lastTurnAt < afterMs) return []
  const lines = [`↩ Bạn hỏi: "${r.lastPrompt}" · ${formatDuration(now - r.lastTurnAt)} trước`]
  if (r.reply !== '') lines.push(`  Claude: "${r.reply}"`)
  if (r.next !== '') lines.push(`  Tiếp theo: ${r.next}`)

  return (width < NARROW ? lines.slice(0, 1) : lines).map(l => truncate(l, width))
}
```

Note the test uses negative `waitSince` with `now = 0` for readability; `item` prints an age whenever `waitSince` is non-zero.

- [ ] **Step 4: Run to see it pass**

Run: `claude plugin test . 2>&1 | tail -3` → `283 pass`, `0 fail`. If the `+N` test fails on an off-by-one in the fitting loop, fix `waitingLine`, not the test.

---

### Task 6: Capture the resume state and the permission ask

**Files:**
- Modify: `hooks/atoms.ts` (`resumeAtom`), `hooks/register.tsx` (hooks), `hooks/constants.ts` (`PROGRESS_TOOL_SPEC.next`, `USAGE_PROMPT`), `hooks/helpers.ts` only if `parseProgressInput` must ignore `next` (it must keep working when `next` is present)
- Test: `hooks/register.test.ts`

**Interfaces:**
- Consumes: `EMPTY_RESUME`, `publishProgress($, items, resume)` (Task 3), `firstLine`, `firstSentence`, `endsWithQuestion` (Task 5).
- Produces: `resumeAtom = atom({ plugin: 'task-progress', key: 'resume' } as const, EMPTY_RESUME as Resume)` in `atoms.ts`; a `publishNow($)` helper in `register.tsx` that every former `publishProgress($, list)` call uses.

- [ ] **Step 1: Write the failing tests** (`hooks/register.test.ts`)

```ts
const readOwn = (disk: Disk) => JSON.parse(disk.files.get(OWN_FILE) ?? '{}')

test('a prompt, then the turn end, publish the resume fields', async ($, on) => {
  mock.clock(on, { now: NOW })
  on('ui.status', () => ({ value: undefined }))
  const disk = mockDisk(on)
  await boot($)

  await $.prompt.submit({ text: 'kiểm lại MR !42\nchi tiết…' } as never)
  expect(readOwn(disk).lastPrompt).toBe('kiểm lại MR !42')
  expect(readOwn(disk).lastTurnAt).toBeUndefined()

  await $.turn.complete({ answer: 'Đã sửa token-first. Còn chờ lead.', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as never)
  expect(readOwn(disk).reply).toBe('Đã sửa token-first.')
  expect(readOwn(disk).lastTurnAt).toBe(NOW)
  expect(readOwn(disk).asks).toBeUndefined()

  await $.turn.complete({ answer: 'Xong.\n\nChọn A hay B?', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)
  expect(readOwn(disk).asks).toBe(true)
  await $.prompt.submit({ text: 'A' } as never)
  expect(readOwn(disk).asks).toBeUndefined()
})

test('another tool ending in parallel does not clear the open permission ask', async ($, on) => {
  mock.clock(on, { now: NOW })
  on('ui.status', () => ({ value: undefined }))
  const disk = mockDisk(on)
  on('tool.call', { tool: 'Read' }, () => ({ result: 'file' }))
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'ls' } } as never)
  await $.tool.call({ tool: 'Read', file_path: '/x' } as never)
  expect(readOwn(disk).waiting).toBe('permission')
})

test('a subagent turn end changes nothing', async ($, on) => {
  mock.clock(on, { now: NOW })
  on('ui.status', () => ({ value: undefined }))
  const disk = mockDisk(on)
  await boot($)
  await $.turn.complete({ answer: 'sub', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer', agentId: 'a1' } as never)
  expect(readOwn(disk).reply).toBeUndefined()
})

test('the progress tool next argument is published and replaced on each call', async ($, on) => {
  mock.clock(on, { now: NOW })
  on('ui.status', () => ({ value: undefined }))
  const disk = mockDisk(on)
  await $.tool.call({ tool: PROGRESS, tasks: [{ subject: 'x', status: 'in_progress' }], next: 'chờ lead duyệt' } as never)
  expect(readOwn(disk).next).toBe('chờ lead duyệt')
  await $.tool.call({ tool: PROGRESS, tasks: [{ subject: 'x', status: 'completed' }] } as never)
  expect(readOwn(disk).next).toBeUndefined()
})

for (const ending of ['allowed', 'denied', 'thrown'] as const) {
  test(`a permission ask is published and cleared when the call ends (${ending})`, async ($, on) => {
    mock.clock(on, { now: NOW })
    on('ui.status', () => ({ value: undefined }))
    const disk = mockDisk(on)
    on('tool.call', { tool: 'Bash' }, async () => {
      // the dialog shows while the call is held
      await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'ls' } } as never)
      expect(readOwn(disk).waiting).toBe('permission')
      expect(readOwn(disk).waitingSince).toBe(NOW)
      if (ending === 'thrown') throw new Error('boom')

      return ending === 'denied' ? { isError: true, text: 'denied' } : { result: 'ok' }
    })
    await $.tool.call({ tool: 'Bash', command: 'ls' } as never).catch(() => undefined)
    expect(readOwn(disk).waiting).toBeUndefined()
  })
}

test('an abort and a new prompt clear a pending ask', async ($, on) => {
  mock.clock(on, { now: NOW })
  on('ui.status', () => ({ value: undefined }))
  const disk = mockDisk(on)
  await boot($)
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: {} } as never)
  await $.turn.abort({} as never)
  expect(readOwn(disk).waiting).toBeUndefined()
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: {} } as never)
  await $.prompt.submit({ text: 'tiếp' } as never)
  expect(readOwn(disk).waiting).toBeUndefined()
})
```

The exact call shapes of `$.prompt.submit`, `$.turn.complete`, `$.turn.abort` and `$.classic.PermissionRequest` on the test engine come from `claude-code/testing` typings; if a name differs, use the typed one and keep the assertions. If raising `classic.PermissionRequest` from inside a `tool.call` hook is refused by the kit, move that raise before `$.tool.call` and keep the clear assertions.

- [ ] **Step 2: Run to see it fail**

Run: `claude plugin test . 2>&1 | grep -E "fail|✗" | head` → the new tests fail (`lastPrompt` undefined, etc.).

- [ ] **Step 3: Implement**

`hooks/atoms.ts`: add `resumeAtom` (above).

`hooks/register.tsx`:

```ts
/** Publishes the list and the resume fields together: the one way this session's record is written. */
async function publishNow($: EngineInterface): Promise<void> {
  await publishProgress($, [...(await read($, todos)), ...(await read($, tasks))], await read($, resumeAtom))
}

/** Changes the resume state and republishes; a failure is logged once and never reaches the turn. */
async function setResume($: EngineInterface, change: (r: Resume) => Resume): Promise<void> {
  try {
    await update($, resumeAtom, change)
    await publishNow($)
  } catch (error) {
    await logOnce($, 'could not update the resume card', error)
  }
}

const notAsking = (r: Resume): Resume => ({ ...r, isAsking: false, askingTool: '', askingSince: 0 })
```

Replace the three existing `publishProgress($, …)` calls (`refreshSessions`, `refreshStatus`, `session.start`) with `publishNow($)`.

Hooks inside `register`:

```ts
on('prompt.submit', async ($, e, next) => {
  if (e.command === undefined) {
    await setResume($, r => ({ ...notAsking(r), lastPrompt: firstLine(e.text), reply: '', asks: false, lastTurnAt: 0 }))
  }

  return next(e)
}).catch((_$, e, next) => next(e))

on('turn.complete', async ($, e, next) => {
  if (e.agentId === undefined) {
    const now = await $.clock.now()
    await setResume($, r => ({ ...notAsking(r), reply: firstSentence(e.answer), asks: endsWithQuestion(e.answer), lastTurnAt: now }))
  }

  return next(e)
}).catch((_$, e, next) => next(e))

on('turn.abort', async ($, e, next) => {
  const now = await $.clock.now()
  await setResume($, r => ({ ...notAsking(r), lastTurnAt: now }))

  return next(e)
}).catch((_$, e, next) => next(e))

on('classic.PermissionRequest', async ($, e, next) => {
  const now = await $.clock.now()
  await setResume($, r => ({ ...r, isAsking: true, askingTool: e.tool_name, askingSince: now }))

  return next(e)
}).catch((_$, e, next) => next(e))
```

If `turn.abort` is a no-args event in the types (see `NoArgsEvent`), drop the `e` use accordingly.

In the existing unmatched `tool.call` hook, clear after the call, in both the success and the `catch` path, before returning/throwing — but only when the call that ended is the tool whose dialog is open (`PermissionRequest` carries no `tool_use_id`, so the tool name is the key; parallel calls of another tool must not clear it):

```ts
const r = await read($, resumeAtom)
if (r.isAsking && r.askingTool === e.tool) await setResume($, notAsking)
```

`prompt.submit` and `turn.abort` stay as backstops.

In the `PROGRESS_TOOL` hook, after `update($, todos, …)`:

```ts
const next = typeof (e as { next?: unknown }).next === 'string' ? firstLine((e as { next: string }).next) : ''
await update($, resumeAtom, r => ({ ...r, next }))
```

(before `refreshStatus($)`, which publishes.)

`hooks/constants.ts`: add to `PROGRESS_TOOL_SPEC.inputSchema.properties`

```ts
next: { type: 'string', description: 'One short line in the user\'s language: the next step, or the decision you are waiting for from the user.' },
```

and append to `USAGE_PROMPT`: ` Pass next with the next step or the decision you wait for from the user, in the user's language, one short line.`

- [ ] **Step 4: Run to see it pass**

Run: `claude plugin test . 2>&1 | tail -3` → `291 pass`, `0 fail`. Run: `claude plugin validate .`. Run: `wc -l hooks/register.tsx` → ≤ 700.

---

### Task 7: The AbovePrompt band

**Files:**
- Create: `hooks/band.tsx`
- Modify: `hooks/register.tsx` (render hook, tick, `resumeAfterMs`), `hooks/constants.ts` (`BAND_TICK_MS = 30_000`, `DEFAULT_RESUME_MINUTES = 5`)
- Test: `hooks/register.test.ts`

**Interfaces:**
- Consumes: `waitingLine`, `cardLines` (Task 5), `sessions`, `resumeAtom` (Tasks 4, 6), `COLORS` from `./style`.
- Produces: `bandTree(ui, waiting: string, card: readonly string[])` in `band.tsx`.

- [ ] **Step 1: Write the failing tests** (`hooks/register.test.ts`)

```ts
const mountBand = ($: Engine, bodyColumns = 100, hasSurvey = false) =>
  $.ui.mount({
    plugin: 'task-progress',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns } as never,
  })

test('the band lists the other account\'s waiting session and no card while active', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  on('ui.status', () => ({ value: undefined }))
  const disk = mockDisk(on)
  disk.put(`${ROOT}/sessions/1.json`, registryFile({ pid: 1, sessionId: SELF, name: 'me' }))
  disk.put(`${HOME}/.claude-b/sessions/5.json`, registryFile({ pid: 5, sessionId: 'd-5', name: 'delta', status: 'busy' }))
  disk.put(`${HOME}/.claude-b/task-progress/d-5.json`, recordFile({ sessionId: 'd-5', waiting: 'permission', waitingSince: NOW - 3 * MIN }))
  await boot($)
  const ui = await mountBand($)
  await clock.settle()

  expect(await ui.find({ type: 'Text', text: /◆ chờ bạn: B·delta \(quyền, 3m\)/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Bạn hỏi/ })).toBeUndefined()
  await ui.unmount()
})

test('the card appears after five idle minutes and goes on the next prompt', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  on('ui.status', () => ({ value: undefined }))
  mockDisk(on)
  await boot($)
  await $.prompt.submit({ text: 'kiểm lại MR' } as never)
  await $.turn.complete({ answer: 'Đã sửa.', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as never)
  const ui = await mountBand($)

  await clock.advance(4 * MIN)
  expect(await ui.find({ type: 'Text', text: /Bạn hỏi/ })).toBeUndefined()
  await clock.advance(1 * MIN + 30_000)
  expect(await ui.find({ type: 'Text', text: /Bạn hỏi: "kiểm lại MR"/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Claude: "Đã sửa\."/ })).toBeDefined()

  await $.prompt.submit({ text: 'tiếp' } as never)
  expect(await ui.find({ type: 'Text', text: /Bạn hỏi/ })).toBeUndefined()
  await ui.unmount()
})

test('a survey, or nothing to show, leaves the band to the engine', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  on('ui.status', () => ({ value: undefined }))
  mockDisk(on)
  await boot($)
  const ui = await mountBand($, 100, true)
  await clock.settle()
  expect(await ui.find({ type: 'Text', text: /chờ bạn|Bạn hỏi/ })).toBeUndefined()
  await ui.unmount()
})

test('a 30-column band shows one card line cut to the width', { options: { resumeAfterMinutes: 1 } }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  on('ui.status', () => ({ value: undefined }))
  mockDisk(on)
  await boot($)
  await $.prompt.submit({ text: 'p'.repeat(80) } as never)
  await $.turn.complete({ answer: 'Đã sửa.', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as never)
  const ui = await mountBand($, 30)
  await clock.advance(2 * MIN)
  expect(await ui.find({ type: 'Text', text: /Claude:/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^↩ Bạn hỏi: "p+…$/ })).toBeDefined()
  await ui.unmount()
})
```

- [ ] **Step 2: Run to see it fail**

Run: `claude plugin test . 2>&1 | grep -E "fail|✗" | head` → band tests fail (nothing rendered).

- [ ] **Step 3: Implement**

`hooks/band.tsx`:

```tsx
import type { EngineInterface } from 'claude-code'

import { COLORS } from './style'

type Ui = ReturnType<EngineInterface['ui']['resolve']>

/** The band: the waiting line (accent) over this session's resume card (muted, its first line plain). */
export function bandTree(ui: Ui, waiting: string, card: readonly string[]) {
  const { Box, Text } = ui

  return (
    <Box flexDirection="column">
      {waiting !== '' && <Text color={COLORS.accent}>{waiting}</Text>}
      {card.map((line, i) => (
        <Text color={i === 0 ? COLORS.text : COLORS.muted}>{line}</Text>
      ))}
    </Box>
  )
}
```

`hooks/register.tsx`: module variables `let resumeAfterMs = DEFAULT_RESUME_MINUTES * MIN` (set from `options.resumeAfterMinutes`, clamped to 1–120) and `let isCardShown = false` (reset in `register`). In `session.start` add

```ts
$.clock.every(BAND_TICK_MS, () => {
  void refreshBand($)
})
```

with

```ts
/** The card depends on the clock: redraw the band only when its visibility flips. */
async function refreshBand($: EngineInterface): Promise<void> {
  try {
    const isShown = cardLines(await read($, resumeAtom), await $.clock.now(), Number.MAX_SAFE_INTEGER, resumeAfterMs).length > 0
    if (isShown === isCardShown) return
    isCardShown = isShown
    await $.ui.invalidate('ui.render')
  } catch (error) {
    await logOnce($, 'could not refresh the band', error)
  }
}
```

and the render hook:

```tsx
on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
  if (e.props.hasSurvey) return next(e)
  const now = await $.clock.now()
  const width = e.props.bodyColumns
  const waiting = waitingLine(await read($, sessions), now, width)
  const card = cardLines(await read($, resumeAtom), now, width, resumeAfterMs)
  if (waiting === '' && card.length === 0) return next(e)

  return bandTree($.ui.resolve(e), waiting, card)
}).catch((_$, e, next) => next(e))
```

Check the exact `$.ui.invalidate` argument in the engine types (`grep -n "invalidate: (" <types>`); the doc example is `$.ui.invalidate("ui.render")`.

- [ ] **Step 4: Run to see it pass**

Run: `claude plugin test . 2>&1 | tail -3` → `295 pass`, `0 fail`. Run: `claude plugin validate .`. Run: `wc -l hooks/*.ts hooks/*.tsx | sort -n | tail -3` → every file ≤ 800, `register.tsx` ≤ 760.

---

### Task 8: Version, docs, live check on both accounts

**Files:**
- Modify: `.claude-plugin/plugin.json` (`version` → `0.12.0`), `.claude-plugin/marketplace.json` (version, if it carries one), `README.md` (a "Band above the prompt" section and the two new options)

- [ ] **Step 1: Bump and document**

Set `"version": "0.12.0"`. README section, in English:

```markdown
## Band above the prompt (v0.12.0)

- `◆ chờ bạn: B·name (quyền, 3m) · …` — other sessions, of every account in `accounts`, waiting for you: `quyền` = a permission dialog, `trả lời` = idle with work left. Longest wait first.
- After `resumeAfterMinutes` idle (default 5) the band shows what you last asked, the first sentence of Claude's answer and the `next` step Claude gave the progress tool. It hides on your next prompt.
- `accounts` (default `~/.claude=A,~/.claude-b=B`): which Claude config directories to read. The session's own directory is always read.
```

- [ ] **Step 2: Full verification**

Run: `claude plugin test . 2>&1 | tail -3` → all pass, 0 fail.
Run: `claude plugin validate .` → `Validation passed with warnings`.
Run: `ls hooks | grep -c '\.js$'` → `0`.
Run: `grep -rn "console\.log" hooks/*.ts hooks/*.tsx | grep -v test` → nothing.

- [ ] **Step 3: Live check (human + agent) — BEFORE any push**

Ask the user to start two throwaway sessions with the working copy, one per account (the installed 0.11.0 must be disabled in those two sessions, or the mod loads twice):

```bash
claude --plugin-dir ~/claude-mods/task-progress
CLAUDE_CONFIG_DIR=~/.claude-b claude --plugin-dir ~/claude-mods/task-progress
```

Start both with the **default** permission mode (not auto: in auto mode the classifier may allow the call and no dialog appears). Check, writing each result into the task report as VERIFIED (what was seen) or FAILED:
1. In the A session, ask for something that needs a permission prompt (e.g. a Bash command outside the allow list) and leave the dialog open. Within ~3 s the B session's band shows `◆ chờ bạn: A·<name> (quyền, …)`. This verifies the INFERRED `classic.PermissionRequest` timing.
1b. Switch A to auto mode (Shift+Tab) and ask for a call the classifier allows: `quyền` must **not** appear in B's band. This verifies the hook fires only for a dialog a person sees.
2. Answer the dialog: the line disappears from B within ~3 s.
3. Leave A idle 5 minutes: A's band shows the card with `Bạn hỏi`, `Claude`, and `Tiếp theo` when the model passed `next`.
4. Type a new prompt in A: the card goes at once.
5. Narrow the A terminal below 60 columns: one card line, no wrapping.

- [ ] **Step 4: Report and stop**

Report test/validate results and the five live checks. **Do not commit, push, or update the installed plugin.** Ask the user whether to commit and push v0.12.0; only after a yes: commit (conventional message `feat: band above the prompt with waiting sessions of every account and a resume card (v0.12.0)`), push `main`, then for each account run

```bash
claude plugin marketplace update task-progress-mods
CLAUDE_CONFIG_DIR=~/.claude-b claude plugin marketplace update task-progress-mods
```

and the plugin update for each config dir — first run `claude plugin --help` and use the update subcommand it lists (the exact form is not verified here) — then restart one session per account and repeat live check 1.
