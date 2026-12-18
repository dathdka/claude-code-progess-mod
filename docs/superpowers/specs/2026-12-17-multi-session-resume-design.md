# Multi-session resume band — design (v0.12.0)

Status: design approved by the user in chat 2026-12-17; this file awaits the user's review. Not committed (commit only when the user asks).

## Purpose

The user runs about ten Claude Code sessions at once, in GNOME Terminal tabs, across two Claude Code Pro accounts (`~/.claude` and `~/.claude-b`), and loses track when switching tabs. Their pains, in their priority order:

1. **D — resume:** coming back to a tab, they forget what that session was doing and what comes next.
2. **B — waiting:** they cannot tell which other session waits for them (a permission prompt, a question) without opening each tab.
3. **A — tab identity:** tabs look alike. *Out of scope for v0.12.0* (see Decisions).
4. **C — accounts:** a pane only sees the sessions of its own account.

Success: in any tab, without opening the pane, the user sees (a) which other sessions, of either account, wait for them and why, and (b) after being away, a short card saying what this session was asked, what Claude last said and what comes next.

## Facts this design rests on

VERIFIED (code of v0.11.0, engine types 2.1.351, `/proc/<pid>/environ`, throwaway spike 2026-12-17, deleted):

- All 10 live sessions run in GNOME Terminal (`GNOME_TERMINAL_SCREEN` set, `TERMINATOR_UUID` unset); 2 use `~/.claude`, 8 use `CLAUDE_CONFIG_DIR=~/.claude-b`.
- `configDir()` in `hooks/sync.ts` returns only the session's own directory; `readSessions` caps at `MAX_SESSIONS = 12` registry files.
- `parseRecord` accepts only `v === 1`; unknown extra keys are ignored.
- The mod API has no call to set a terminal tab title or to rename a session. `remotinator` exists but only drives Terminator.
- `tool.check`'s `ask` verdict can still be settled by the auto-mode classifier, so it does not mean a person is asked.
- `register.tsx` is 767 lines (limit 800).
- The engine allows only one `tool.call` hook without a matcher; `hooks/activity.ts` path already owns it.

INFERRED (verify during implementation, first task that needs it):

- `classic.PermissionRequest` fires exactly when a permission dialog is shown to the person.
- A permission prompt leaves the registry `status` at `busy`.

## Decisions

- **A is dropped for v0.12.0.** No API sets a GNOME Terminal tab title; writing OSC sequences straight to the session's tty risks corrupting a frame and being overwritten. The user renames sessions with `/rename` instead. An OSC spike may come later as its own task.
- **One surface:** the AbovePrompt band. Present in every tab whatever the pane's state or the terminal width.
- **No model calls.** The card is built from captured text plus the model's own `next` field.

## Design

### 1. Record: optional fields on v1

`ProgressRecord` stays `v: 1` and gains optional fields:

| Field | Type | Source |
| --- | --- | --- |
| `lastPrompt` | string ≤ 80 | `prompt.submit`: the submitted text, first line, control chars stripped |
| `reply` | string ≤ 80 | `turn.complete`: first sentence of `$.session.messages({ last: 1 })` when its role is assistant |
| `next` | string ≤ 80 | the progress tool's new optional `next` argument |
| `asks` | `true` | `turn.complete`: the answer's last non-empty line ends with `?` / `？`; cleared on `prompt.submit` |
| `waiting` | `'permission' \| 'answer'` | see section 2; absent = not waiting |
| `waitingSince` | number (ms) | when `waiting` was set |
| `lastTurnAt` | number (ms) | `turn.complete` |

Why not v2: each account loads the mod from its own plugin cache and open sessions keep old code; a v2 record would be rejected by old readers and their rows would silently lose progress. Old readers ignore the new keys; new readers treat each missing field as absent. `parseRecord` validates each new field independently (a bad one is dropped, the record kept).

All text from another session's file passes through the existing `plain()` and `truncate()` before drawing.

### 2. Waiting detection

- **`permission`:** set in a `classic.PermissionRequest` hook (it calls `next(e)` and never changes the decision), remembering `tool_name` (the hook input has no `tool_use_id`). Cleared when a call of that same tool finishes (in the existing unmatched `tool.call` hook, after `await next(e)`), on `turn.abort`, and on `prompt.submit`.
- **`answer`:** computed by the reader: registry `status` is `idle` and either the record's `asks` is true (set at `turn.complete` when the last non-empty line of the answer ends with `?` or `？`) or the list has unfinished tasks (`total > 0`). An idle session with no list and no question is not waiting. `waitingSince` for it is the registry's `statusUpdatedAt`. *(Plan revision 2026-12-17: the question is read from the answer's last line, not from `reply`; this replaces v0.11.0's rule that counted every idle session with an unfinished or empty list as waiting, in the pane and the toast too.)*
- **Done:** `idle`, all tasks completed. Not shown as waiting.
- A record's `waiting: 'permission'` overrides the registry `status`.
- `notification_type` values of the `Notification` hook are not in the types and are not used.

### 3. The AbovePrompt band — at most 4 lines

```
◆ chờ bạn: B·build-api (quyền, 3m) · B·docs-21 (trả lời, 12m) +2
↩ Bạn hỏi: "kiểm lại MR !42 sau khi lead chặn…"  · 18m trước
  Claude: "Đã sửa token-first, đã push."
  Tiếp theo: chờ lead duyệt lại !42
```

- **Line 1 — waiting line:** other sessions of every account whose state is waiting, longest-waiting first; each `<label>·<name> (<quyền|trả lời>, <duration>)`; what does not fit the width becomes `+N`. Hidden when none waits.
- **Lines 2–4 — resume card of this session:** shown when this session has been idle at least `resumeAfterMinutes` (default 5) since `lastTurnAt`. Line 2 `↩ Bạn hỏi: "<lastPrompt>" · <age> trước`; line 3 `Claude: "<reply>"`; line 4 `Tiếp theo: <next>`, left out when `next` is absent. Hidden at once on `prompt.submit`.
- A `$.clock.every(30 000)` tick re-evaluates the card condition and invalidates the band only when its visibility changes. The waiting line redraws from the existing 3 s session poll.
- Narrow terminal (< 60 columns): each line truncated; the card shrinks to line 2 only.
- No band content → `next(e)` (no row).
- Labels are Vietnamese, matching the rest of the pane.

### 4. Two accounts

- New `userConfig.accounts` (string): `~/.claude=A,~/.claude-b=B` by default; `~` expands to `HOME`. A malformed entry is skipped and logged once to debug.
- The reader lists `sessions/` and `task-progress/` of every configured directory; a missing directory is empty, not an error. The cap becomes `MAX_SESSIONS = 30` per directory (10 live today), which makes the v0.7.0 `+N more` undercount unreachable in practice. The session's own config directory is always read, even when `accounts` does not list it (label empty). Orphan records are removed only in the own directory; each account cleans its own.
- A session still writes its record only into its own config directory (`configDir()` unchanged). Its own label is the entry whose directory matches `configDir()`; none matching → no label.
- Session rows in the pane and in the waiting line carry `<label>·` before the name.

### 5. Code layout

- **First:** split `register.tsx` (767 lines) so the band can be added: move the pane drawing into `pane.tsx` and the session-poll wiring into its own module. No behaviour change; all existing tests stay green.
- New pure modules with tests: `accounts.ts` (parse config, label of a dir), `waiting.ts` (state of a row from registry + record), `resume.ts` (card lines from record + clock + width), `band.tsx` (AbovePrompt render). `share.ts` gains the optional fields and their parsing.
- Hooks added: `prompt.submit`, `turn.complete`, `turn.abort`, `classic.PermissionRequest`, `ui.render` on `{ component: 'AbovePrompt' }`; the existing unmatched `tool.call` hook gains the permission clear.
- Progress tool: optional `next` (string); its description asks the model to fill it with the next step or the decision it waits for. Model compliance is not guaranteed; the card hides the line when absent.

### 6. Error handling

Every new hook catches its own errors, logs once to debug through `logOnce`, and never throws into the turn. A failed read keeps the last band content.

### 7. Testing

- Unit tests per new module (parse/compat of old and new records, waiting rules, card visibility at 4:59 / 5:00, truncation and `+N`, narrow width, account parsing).
- `claude plugin test` for the band render.
- Manual, both accounts: an A session's band shows a waiting B session and vice versa; a permission prompt in one tab shows `quyền` in another within ~3 s; the card appears after 5 min idle and vanishes on the next prompt.

### 8. Rollout

Bump to v0.12.0, update the marketplace entry, refresh the plugin cache of **both** `~/.claude` and `~/.claude-b`, restart one session per account, run the manual checks above. Commit and push only when the user asks.

## Out of scope

Tab titles (A), native notifications, model-written summaries, focusing another tab, history of finished sessions.
