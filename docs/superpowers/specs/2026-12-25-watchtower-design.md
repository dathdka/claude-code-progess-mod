# Watchtower: six features that watch the work

Status: approved by the user on 2026-12-25 as a list ("do all of them, no more questions"). The choices below were made without a further review.

Version 0.25.0. Branch `feat/watchtower`.

## Rules for all six

- The repository is public. No host name, address, account name, transcript text or task title of a real project appears in code, tests, docs or fixtures. Use `db.example.com`, `192.0.2.10` and invented tasks.
- Text in the pane is Vietnamese; code, comments and docs are simple English.
- Files stay under 800 lines and functions under 50. Each feature has its own module: pure functions, plus thin functions that take `$` first. An atom is declared in every file that reads it. `register.tsx` and `pane.tsx` only get short calls.
- A failure in a feature never reaches the tool call, the prompt or the turn.
- The pane gets no new section that is always there. A feature with nothing to say takes no row.
- One colour marks what needs a look (`lamp`); red (`warn`) is for warnings only.

| Feature | Where in the pane | Spends tokens |
|---|---|---|
| Witness | Rows at the top of the list in `Việc`, only when a claim lacks evidence | Yes, one small call per long answer |
| Night shift | Rows in `Việc` while its queue is not empty | Yes, only once started |
| Council | A button and its result in `Plan` | Yes, only on a press |
| Territory | Tab `Đất`; an alarm row in `Việc` | No |
| Production gate | A red row under the painting while a production command runs, and a dialog before a write | No |
| Chronicle | Buttons in tab `Đất`; plays in the painting | No |

## 1. Witness (`witness.ts`, `ledger.ts`)

Checks what Claude claims against what it ran.

1. `ledger.ts` keeps, per session, the calls since the user's last prompts: a number, the tool, what it was asked (command, path) and the head and tail of what came back, with its exit state. The oldest go first when the total passes a cap. Reports of subagents are entries too. The user's own prompt is an entry, so that a repeated fact of theirs is not called unproven.
2. When a main-thread turn ends with an answer of at least 300 characters, after at least one tool call, a small model gets the ledger and the answer, both as data. It returns at most 6 claims about checks, results or state, each with `proven`, `contradicted`, `missing` or `unclear`, and the number of the entry it rests on.
3. The code, not the model, has the last word where it can: a `proven` or `contradicted` that names no existing entry becomes `unclear`.
4. Only `contradicted` and `missing` are drawn: `✗ <claim>` with `trái với lệnh đã chạy` or `không thấy bằng chứng`. `unclear` is only counted.
5. A press puts a prompt in the box that asks Claude to prove or withdraw the claim. Nothing is sent.
6. The call is not awaited. Its result is dropped when a new prompt came meanwhile. The rows go with the next prompt.

Option `isWitnessOn`. Its default depends on a measurement on about 30 real answers, labelled before the model's output is seen. Bar set in advance: of the claims marked `✗`, at least 80% are right. Below the bar it ships off.

Outcome: a first version crossed 3 claims of the 30 answers, all wrongly. Two rules were added: a `missing` that quotes an entry is `unclear`, and a second model (Sonnet) has to uphold each cross. After that 1 cross on the 30 answers, a fair one, and 13 of 15 planted false claims were found with no wrong cross. It ships on. The answers were honest, so the bar rests mostly on the planted claims, and on the same answers the prompts were tuned with.

## 2. Production gate (`prodgate.ts`)

Option `prodPattern`, a regular expression over a command segment (host, address, port); empty means off. It is independent of the automation level.

- A segment counts only when it starts a network or database client (curl, wget, http, psql, pg_dump, mysql, mongosh, mongo, redis-cli, kubectl, helm, ssh, scp, rsync, kafka tools, `sudo -u X <client>` and the like) and matches the pattern. `grep`, `echo`, `cat` of a host do not count. Quotes are read, not stripped: the SQL is inside them.
- `write`: SQL that changes data or structure, HTTP methods other than GET and HEAD (a body without a method is POST) except known read endpoints (`_search`, `_count`, `_msearch`, `_mget`), Redis, Mongo and kubectl verbs that change something. `unknown`: a client whose action cannot be read (a file of SQL, a shell over ssh). `read`: everything else.
- `write` and `unknown` open the permission dialog with the reason. In a turn started by the night shift they are denied with the reason, so the queue cannot hang.
- While a production command runs and for 60 seconds after, a red row says `PROD` and the action.
- It reads the text of the command: a net for the common forms, not a security boundary. The README says so.

## 3. Territory (`territory.ts`)

- Each session notes the files it edits with Edit, Write and NotebookEdit: absolute path and time, the latest 40. They go in its record as an optional field `files`, read defensively as the other optional fields are. The record's version stays 1.
- Tab `Đất`: a block per repository, a tile per folder, brighter with more edits, and the files both this and another session touched on top.
- A clash is one absolute path edited by this session and by another live one within 60 minutes. The model is told in the result of its Read or Edit of a file another session edited in that time, once per file and other session, and the pane shows an alarm row in `Việc`. It only warns.
- Edits made by shell commands are not seen. The README says so.

## 4. Chronicle (`chronicle.ts`, `tools/chronicle.py`)

- `tools/chronicle.py index` reads the session logs of the accounts' `projects` folders outside the mod and keeps a small index (per session: start, end, prompts, tool calls, edits, commits, tasks finished, tokens), so that later runs read only files that changed. Links are followed once and sessions counted once.
- `tools/chronicle.py timeline --range day|month` prints a JSON timeline of at most 120 steps: the time, the number of windows lit and the running totals. `gif` renders it over the painting with Pillow.
- No title, prompt or project name goes into the timeline or the GIF.
- The pane's buttons `Hôm nay` and `Tháng này` play the timeline in the painting (or the cell art): the windows light as the work was done, with the date and totals under it, in about 20 seconds. `Xuất GIF` writes the file and says where.
- Needs `python3`; the GIF needs Pillow. Without them a toast says what is missing.

## 5. Night shift (`night.ts`)

- `/task-progress-night add <work>`, `list`, `drop <n>`, `clear`, `start`, `late`, `stop`. The queue belongs to one session.
- `start` begins at once. `late` begins when the 5-hour window resets within 90 minutes and still has room.
- The next item is sent only when: the session is idle for 20 seconds, no permission dialog is open, the last answer ended normally and does not end with a question, the prompt box is empty, and the quota is below the caps.
- Caps: `nightMaxItems` (default 5), `nightMaxFiveHour` (default 80%), `nightMaxSevenDay` (default 85%). At the 5-hour cap the shift waits for the reset; at the 7-day cap or without a quota reading it stops.
- Items are sent without `consent`: a turn of the shift is never the user's, so the automation level and its gate hold as they are. The text says that it approves nothing that was pending and asks for a report of what was left out.
- It stops on an error, an interruption, a question or a prompt the user types. It never tries an item again.
- When it ends, a card lists each item: done, stopped or not started, and what the shift cost.

## 6. Council (`council.ts`)

- A button `Hội đồng` in `Plan` and the command `/task-progress-council [path]`.
- Three agents read the plan and the code it names, with Read, Grep and Glob only, on Sonnet, at most 25 turns: `breaker` looks for what fails, `minimalist` for what can go, `operator` for running it, rollback and data.
- Each returns JSON: a vote (`go`, `fix`, `stop`), and at most 4 points with a severity, a sentence and the place.
- The pane shows the three votes, then the points, the ones several members raise first. A press on a point puts a question about it in the prompt box.
- The members' reports are taken by the mod and do not start a turn of the main conversation. One council at a time. A reply that is not the JSON asked for shows as a lost vote, not as a yes.

## Tests

Each module has tests of its pure functions and of its hooks through the test engine. The gate is also run over all shell commands of the existing logs, offline, to count false alarms; only counts leave that run. Then the whole suite, the type check, the validator, and a run in a real Ghostty at a narrow and a wide size.
