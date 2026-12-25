# task-progress

Claude Code mod: a pane that tracks the session's todo/task list with a progress bar and percent done. Also puts `tasks x/y · %` on the status line, except in the desktop app. Slash commands: `/task-progress` and `/task-progress-tell`.

## How it gets its data

- Claude's `TodoWrite` and `TaskCreate`/`TaskUpdate`/`TaskList` calls are picked up automatically.
- The mod also registers its own tool, `mcp__task-progress__progress`, so the pane works in sessions without those tools. The model sends the full list `{ tasks: [{ subject, status, parent? }] }` at the start of multi-step work and again when a step starts or finishes.

## The pane (v0.31.0)

From top to bottom:

- **Scene:** runs to the pane's edges; see below.
- **`Nên làm tiếp`:** the one thing worth doing now, and why; see below.
- **Tabs and progress:** the tabs `Việc   Plan`, at the right `4 / 8, còn khoảng 12m, 2 agent` (tasks done, an estimate of the time left, subagents seen in the last 15 seconds), and a thin bar under them. A tab shows only when its view has something.
- **Tasks:** every task in its own order, one row each: `✓` done, `●` running, `○` left to do. A list longer than its rows scrolls to the running task and counts the rest (`↑ 3 mục`, `↓ 5 mục`). Tasks that name the same `parent` stand under it with a count (since v0.17.0), and a parent whose tasks are all done folds to its own row; the model is told to give parents to a list of more than 6 tasks or of several parts:

  ```
  ✓ Memory                                       2 / 2
  ● Pane                                         1 / 3
    ✓ Quota of both accounts
    ● Hide the log rows
    ○ README
  ```

- **Other sessions**, grouped under the list: `Chờ bạn`, `Đang chạy`, `Đã xong`, each with its count.
- **`Luồng`:** a tab with every task of every session, with a board script set; see below.
- **`Đang theo dõi`** (what other people have to change), **`Repo`** and **`Hạn mức`** (context and quota).
- **`Tự động`:** the automation level, always shown; see below.

Each part has a title and a rule; one with nothing to show is not drawn.

One colour, the lamp yellow of the painting's windows, marks progress, the running task, the open tab and a session that waits for you. Red marks warnings only.

The tabs keep their row whichever view is open and whatever the other sessions do.

A short pane closes blank rows first, then drops the finished sessions, the repositories, the watches, the busy sessions, and the ones that wait for you last. The task list keeps up to six rows until all of those are gone, the opening screen the rows it has, up to 14, and the board 14. The quota is not part of this: it has its rows first and looks the same whatever else the pane shows (v0.23.1): the own figures from 14 rows on, each other account from one row more.

### Scene

The scene is a pixel-art citadel (an Erdtree at sunset behind a great citadel). The citadel has 16 windows, all dark at rest; they light up as tasks finish and all glow when the list is done. The scene is 96 columns x 16 rows, cropped around the centre in narrower panes and from the top in shorter ones; a pane that is too small shows the text layout alone.

In Ghostty and kitty the scene is a painting instead (v0.13.0, by night since v0.22.0): the same citadel in full detail, drawn by the terminal from `assets/citadel/NN.png`, where `NN` is the number of lit window groups (0 to 16, the great tower last). Its foot fades into the pane's background. It keeps its 5:2 shape in the terminal's own cell size, 6 to 16 rows tall (up to 20 in a pane with rows to spare), and is centred when that makes it narrower than the pane. Inside tmux, over ssh, in other terminals and in panes too small for it, the cell-art scene above is drawn.

In the Code tab of the Claude desktop app (v0.27.0) the pane shows the same painting. What lives in it moves there too since v0.30.0: the fires and windows of the towers, the village, the weather, the knight, the dragon, the foe's bar and all the shows. The app plays them by itself as animated SVGs laid over the painting, so the session paints no frames; a press on the knight opens its tab, whose collection has its pictures too. The pane fills the app's panel to the bottom, and its rows and painting grow with the panel when you widen it (v0.27.1). Under the painting the pane is set in the app's own font and says less than in a terminal (v0.32.0): the list holds the tasks still open, what is done is in the large count and in the bar, which has a segment per task; another session takes one row; the accounts' quotas share one, and the title rules, the line under the painting and the `Repo` section are gone. What the pointer rests on opens its card over the foot of the painting. VS Code and the mobile apps show the text layout alone.

#### What lives in the painting (v0.21.0, painted since v0.22.0)

| In the painting | Means | The pointer on it | A press |
|---|---|---|---|
| A fire on a tower | A session waits for you | Its name, what it waits for, how far it is | Puts `/task-progress-tell "<name>"` in the prompt box |
| A tower whose windows flicker | A session at work | The same | The same |
| A dark tower | A session at rest | The same | The same |
| A house below the castle | A task that reached production this month (needs a board script) | Its title and when, and the other tasks under its roof | Opens the task on the board, or copies its request's link, if it has one |
| A knight, and at times a dragon (v0.26.0) | What you have done so far; the last phase of the list | The knight's level and abilities | The knight opens its tab |
| Fireworks | A task has just reached production | | A press on the sky fires them for fun |

There are 9 towers; with more sessions those that wait, then those at work, get one, and a session keeps its tower while it lives. The village has 36 houses; once all stand, later tasks move in with the first ones. It starts anew each month and is as old as the board script's `built` list. Fireworks found while you look elsewhere wait up to an hour for you; each open session shows them once.

The lights move ten times a second, and only while the window has the focus. Measured over 33 seconds, that took Claude Code from 8% to 11% of one processor core; the terminal has more to draw too, how much depends on its graphics. With reduced motion set, or the option `isMotionOn` off, they stand still and there are no fireworks. All this needs Ghostty or kitty, or the desktop app (v0.30.0), where it goes on without the focus; elsewhere the scene stays as it was.

#### Castle moments (v0.24.0)

| In the painting | Means |
|---|---|
| Sparks fly from the tree to a window, which flares | A task is done. Tasks done while you looked elsewhere share one ray |
| A red bar at the painting's foot, a name and `còn 2 / 5` under it | The phase at work and its tasks left, with two or more phases (the list's parents, else the plan's phases). Each task done is a hit |
| `CƯỜNG ĐỊCH ĐÃ GỤC` | A phase of two or more tasks is done, and others are left |
| The tree flares, a golden wave lights the castle, `ĐẠI NGHIỆP HOÀN THÀNH` | A whole list of three or more tasks is done |
| Leaves fall beside the castle | What the session cost in the last minute: few above $0, more from $0.3, many from $1. They are embers from 80% of the 5-hour quota |
| Clouds, rain and lightning | A test run failed. It rains for 45 seconds, then the clouds stand still until a test run passes, 30 minutes at most |

One show plays at a time, and only while the window has the focus; those due earlier wait up to an hour. The first list a session sees plays nothing. With `isMotionOn` off or reduced motion there are no shows, leaves or rain; the clouds and the bar stay, without moving.

A shell command counts as a test run when it starts a known runner (jest, vitest, mocha, pytest, go, cargo, node --test, maven, gradle, an `npm test` script and others). Its summary decides, then its exit code. A command that was stopped or whose output tells nothing changes nothing.

Mods run without a compiler (no JIT), so a loop over every pixel costs about 40 times what it does in Node, while copying whole arrays costs next to nothing. The big pictures are therefore worked out once, in small steps, and a frame only puts them together. Median time a frame in that runtime, with cells of 10x22 pixels:

| | 58 columns | 96 columns |
|---|---|---|
| Ray | 6 ms | 13 ms |
| Leaves, the most | 4 ms | 9 ms |
| Storm | 2 ms | 2 ms |
| Fallen phase | 11 ms | 32 ms |
| Awakening | 24 ms | 48 ms |

The titles are light masks in `assets/citadel/titles.bin`, made by `python3 tools/gen-titles.py` (needs Pillow and the Noto Serif font).

**Cards:** the pointer on a task or a session in the lists shows its details over `Nên làm tiếp`, in any terminal that reports the pointer, so no row moves. A pane too short for the advice has no cards.

The mod lays all of it over the picture itself: `assets/citadel/scene.bin` holds the painting's pixels (a palette, the dark frame, and what each lit window group changes), `sprites.bin` the houses, fires, tower windows and the firework, cut from paintings, and `hooks/cuts.ts` where each lies.

All of these are generated from the AI-generated images in `tools/art`: the castle at night, the same castle at sunset, and the sunset once more with a village, with lit windows and with fires, so that what differs is what was added. `python3 tools/gen-citadel.py [--preview out.png]` (needs Python 3 and Pillow).

The cell-art scene is generated: `python3 tools/gen-world.py [--preview out.png]` rewrites `hooks/world.ts` (needs Python 3 and Pillow).

## Keeping the list current

The model has to call `progress` itself, so the mod nudges it four ways:

- A system-prompt section tells the model to send the full list before work of 2+ steps and to update it whenever a step starts or finishes.
- After 10 tool calls of the main session without a list update, while a task is `in_progress`, the pane shows `N lệnh chưa cập nhật` in red in place of the estimate.
- At the same moments (10, 20, 30… calls) the tool result also carries a short reminder only the model reads, asking it to call `progress` with the full list.
- Calls made by subagents never change the pane list (they get an acknowledgement and nothing else).

The updates themselves leave no row in the transcript (since v0.17.0), as the pane shows the list; a failed one is still drawn, and ctrl+o shows them all.

## What to do next (v0.20.0)

With other sessions open or a task board set, three rows above the tabs name one thing to do, for how long it has waited, and why. The first of these that there is:

1. A session stopped at a permission dialog.
2. The session that has waited longest for your answer, up to a day.
3. A task whose turn is yours on the board: a stuck one first, then the oldest.
4. A session left waiting for over a day.
5. A task stuck with somebody else, as a reminder to ask.

A press on it puts the message command for that session in the prompt box, or opens the task on the board; nothing is sent. A permission dialog can only be answered in its own session, and a message from here never counts as your approval. The session named there is not listed again under `Cũng chờ bạn`. With nothing to do the rows stay and say so, so what is under them does not move. They are left out when fewer than 4 rows would remain for the list.

## Return card (v0.20.0)

A session idle for `resumeAfterMinutes` (default 10, 1-120) shows a card over its list in the tab `Việc`, until your next prompt:

```
Khi bạn quay lại ─────────────────────────────── 42m
Đã làm    Fixed the search and its tests
Thay đổi  3 việc xong (7 / 8), 5 file chưa commit
Cần bạn   Approve the push
```

- **`Đã làm`, `Cần bạn`:** one Haiku call per idle spell sums up Claude's answers since your prompt. It counts toward your usage. An answer of up to 240 characters needs no call. Without the call (option `isReturnSummaryOn` off, or no reply) the card shows the first sentence of the last answer and the `next` step.
- **`Thay đổi`:** counted by the mod: tasks finished since your prompt, files not committed and commits not pushed in the repositories edited since.

While the pane does not show the card, the one above the prompt stands in; see the band.

## Other sessions

Every session with the mod publishes its progress to `~/.claude/task-progress/<sessionId>.json` (or under `$CLAUDE_CONFIG_DIR`), and each pane reads Claude Code's own session list plus those files every 3 seconds. Under the list it shows the other sessions in three groups:

```
Chờ bạn ──────────────────────────────────────────── 2
B Fix the order API                                 3m
  Chờ duyệt: Bash
A Price table                                      18m
  Waiting for your OK: commit and push

Đang chạy ────────────────────────────────────────── 1
A Search page                                     3 / 5

Đã xong ──────────────────────────────────────────── 1
A Docs                                             42m
```

- **`Chờ bạn`:** a permission dialog is open, or the session is idle and its last answer ends with a question, it left a `next` step with the progress tool (since v0.16.0, also when its list is finished; since v0.29.0 not when the line only says that nothing is left), or its list has work left. The second line says for what: the tool the dialog asks about (its name only, never its input), else the `next` step, the first sentence of the answer that asks, or the open task. Longest wait first.
- **`Đang chạy`:** a busy session with its tasks done.
- **`Đã xong`:** any other session with its time since; a status the mod does not know is shown as `<status> <age>`. A session without the mod never counts as waiting. In the desktop app the sidebar lists the sessions the app started in the same account: this group (v0.29.0) and `Đang chạy` (v0.31.0) leave them out, and `Chờ bạn` keeps them, as it says for what they wait.

The first two groups show 5 sessions and the last one 3; the count in the title is of all of them. A session's account label (`A`, `B`) comes first. When a session goes from busy to idle a toast says so; option `isWaitSoundOn` (default off) also plays the jingle. Message a session with `/task-progress-tell <name prefix> <message>`: the first word, or a name in double quotes, is matched as a prefix of the session name or id (an exact name wins; an ambiguous prefix lists the candidates with their id), and the rest is the message. Files of ended sessions are removed when they end, and files left by crashed ones after a day.

Click a session under `Chờ bạn` to put `/task-progress-tell "<its name>"` in the prompt box, ready for the message. A draft you typed is never replaced: a toast says so instead. The other session reads the text as a message from another session, not as your approval.

### Desktop notification

Claude Code raises its own notification when a permission dialog has waited about 6 seconds, or a finished session about a minute, without a key press. It names neither the session nor the reason, so the waiting session adds a second one through the same channel: `B Fix the order API` / `Waiting for your OK: commit and push`. A finished session that waits for nothing adds none. Mods cannot change or drop the first one. Option `isWaitNotifyOn` (default on) turns the second off. A session drawn in the desktop app alone adds none (v0.29.0), as the app raises its own.

## Automation level (v0.18.0)

The last row of the pane says how far the session goes without asking you. Click a level to change it:

| Level | Claude may, without asking |
|---|---|
| `Hỏi từng bước` | Nothing new: the mod adds no text and stops no command |
| `Tới push` | Commit on a feature branch and push it, once tests and linter pass |
| `Tới MR` | The same, and open a merge or pull request into a branch of `prTargets` (default `test`) |

- **One session only:** every session, `/clear` and resume start at `Hỏi từng bước`, and a conversation that was raised before is told that the old level is void. Nothing but a press on the row changes the level.
- **How Claude learns it:** raising the level sends one short prompt, so work that waited for that approval goes on (it costs a turn). After that a note goes beside each prompt. Lowering it sends nothing and holds at once: commits, pushes and merge requests open a dialog until you write again.
- **What still asks:** above `Hỏi từng bước`, a merge, a forced push, and any push that is not `git push <remote> <feature branch>` spelled out open a permission dialog. In a turn you did not type (a watch that woke the session, a background task) so do merge requests the level does not cover and commands that match `askPattern`.
- **Its limit:** the mod reads the text of a shell command. A command inside a script file, or spelled in an unusual way, gets past it. Protect the branches on the server too. The mod only ever adds a question; it never allows a command that Claude Code would stop.

## Watching merge requests and threads (v0.18.0)

With `watchPattern` and `watchCommand` set, the pane watches what a session opened and wakes that session when it changes, so you do not have to type "merged". Both are empty by default, and then nothing is watched.

1. A shell command that matches `watchPattern` succeeds. The mod runs `watchCommand --detect` with `{ "command", "output" }` on standard input. The script prints a JSON array: `[{ "key": "mr g/r:4", "label": "MR !4 r", "args": ["--mr", "g/r:4"] }]`.
2. Every 2 minutes the mod runs `watchCommand <args> --once`. Exit 3 means nothing yet. Exit 0 comes with one JSON line per event: `{"event": "mr_merged", "target": "test", "built": true}` (`built` is optional: `false` when the image is still missing, `null` when nobody can tell), `mr_closed`, `{"event": "thread_reply", "count": 2}` or `{"event": "http_status", "status": 200}`. Any other exit is a failure, with an optional `{"event": "error", "detail": "…"}`.
3. An event ends the watch and starts a turn that says what changed (when the prompt cannot enter, the next look tries again). It is news, not an approval, and never quotes what a colleague wrote.

A watch stops after 8 hours or 5 failures in a row; the pane then shows why. Watches end with the session.

| Option | Meaning |
|---|---|
| `prTargets` | Branches `Tới MR` may open merge requests into, comma-separated |
| `prPattern` | Regular expression for your own command that opens a merge request into one of them (`gh` and `glab` are known) |
| `askPattern` | Regular expression for commands that need you in a turn you did not type |
| `watchPattern` | Regular expression for commands whose result to watch |
| `watchCommand` | Path of the watcher script |

## Witness (v0.25.0)

After an answer of 300 characters or more that followed at least one tool call, a small model (Haiku) holds its claims against the record of the session: the commands and their output, the reports of subagents and what you wrote. A claim that nothing bears out, or that the output contradicts, goes to a second model (Sonnet). Only when that one agrees too does the pane show it above the list:

```
✗ Opened the page in a browser      không thấy bằng chứng
✗ 40 tests pass                     trái với lệnh đã chạy
```

A press puts a prompt in the box that asks for the proof; nothing is sent. The rows go when the next turn starts.

- The record keeps the start and the end of each output, about 60,000 characters in all; the oldest entries go first. What a cut may hide counts as unclear and is not shown.
- What a verdict rests on is checked by the mod: the quoted words must stand in the record.
- Measured on 30 past answers, and 15 of them with a planted false claim: one cross on the 30, a fair one, and 13 of the 15 planted claims found. The prompts were tuned on the same answers, so expect somewhat less.
- It costs a Haiku call per long answer, and a Sonnet call when there is something to accuse. From 90% of the 5-hour quota on it rests. Option `isWitnessOn`, on by default.

## Production gate (v0.25.0)

Set `prodPattern` to a regular expression that matches your production hosts, addresses or ports, for example `(^|[^\w.-])db\.example\.com(?![\w.-])`. Empty means off.

A shell command (Bash or a Monitor watch) whose client (curl, psql, redis-cli, kubectl, ssh, scp and the like) goes to a matching target is read:

- a change (SQL that writes, an HTTP method other than GET or HEAD, a write verb) or an action that cannot be told (SQL from a file, a function that is no known read-only builtin, a shell over ssh) opens a permission dialog, at every automation level;
- a read runs as usual.

While such a command runs, and for a minute after, a red `PROD` row stands under the painting.

It reads the text of the command. It catches the common forms and is not a security boundary: a script that connects by itself, or a host taken from a file, gets past it. A POST that only reads still asks.

## Territory (tab `Đất`, v0.25.0)

The pane notes the files this session edits with Edit, Write and NotebookEdit (the latest 40, subagents included) and shows them in the tab `Đất`: a block per repository and a tile per folder. A wider tile has more files; a brighter one has more edits.

When another live session edited one of your files within the last hour:

- the tile turns red and the file is listed on top of the map;
- `Việc` shows a row such as `⚠ billing-fix cũng vừa sửa order.service.ts (3m trước)`;
- Claude is told when it reads or edits that file, once per file and session.

It only warns, it never blocks. Edits made by shell commands are not seen. The paths go into the session's own record, in a folder only you can read.

## The knight (tab `Hiệp sĩ`, v0.26.0)

A knight stands beside the castle and grows with what you do. Every deed counts; which knight it becomes is partly luck, and every knight goes into a collection.

| Deed | Essence | School |
|---|---|---|
| A prompt you typed | 1 | |
| A file edited, once between two prompts | 1 | Tro |
| A task of the list done | 2 | |
| A subagent finished | 3 | Thống Lĩnh |
| A test run passed, when a file was edited since the last one | 3 | Phán Quan |
| A commit | 5 | Tro |
| `gh pr merge` or `glab mr merge` | 15 | |

- **Levels:** level n to n+1 costs 16·n essence. Nothing is ever taken away.
- **Contract, level 5:** one of three lines is drawn. 90% of the odds follow the schools you fed, 10% are even. Commits and edits are far more common than the rest, so essence of `Tro` counts a quarter here.
- **Levels 12, 20 and 30:** a new picture and a new ability. An ability puts a prompt in the prompt box, for example `Chia quân`, which hands the open tasks to subagents. Nothing is sent, and what the level of automation covers stays the same.
- **Seals:** each level gives one. Before the contract, five of a line choose it.
- **The hall:** a knight of level 30 can go there, with two presses. The next one starts at level 1 and keeps seals and collection.
- **The dragon:** it lands for the last open phase of a list with two phases or more, if that phase has two tasks or more. Each task done is a strike, and its fall leaves a seal.

| Line | School | Rarity |
|---|---|---|
| Long Thương | Tro | Hiếm |
| Thiên Sứ Gãy Cánh | Phán Quan | Sử thi |
| Hóa Thân Cây Vàng | Thống Lĩnh | Huyền thoại |

The knight is one file for all sessions and accounts, `$XDG_DATA_HOME/task-progress/knight.json` or `~/.local/share/task-progress/knight.json`: numbers, line names, dates and hashes, no titles or paths. The copy from before the last level is `knight.bak.json`. A file that cannot be read is left alone and the tab says so. A commit followed by a pipe or another command counts only when git's own line about it is in the output. A prompt that is a slash command counts nothing.

The figures show in Ghostty and kitty, and in the desktop app (v0.28.0, moving since v0.30.0); the tab works everywhere, and elsewhere the news come as toasts. They move while the window has the focus.

Measured in three sessions side by side, Claude Code took about 21% of one core without a knight, 23% with it and 25 to 35% with the dragon too. A contract, a new stage or a first blow takes 50 to 90% for a few seconds: its frames are made then, and kept.

The pictures come from `tools/art/knight`; `tools/gen-knights.py` cuts them out, works out how they move and writes `assets/knights` and `hooks/figures.ts` (needs numpy and Pillow). `python3 tools/gen-desk.py` then makes the frames the desktop app plays, `assets/desk`, with the code that paints them in a terminal and the painting in finer detail (needs bun, numpy and Pillow with AVIF; `--small` leaves the figures as they are).

## Night shift (v0.25.0)

A queue of work that Claude does one by one while you are away.

```
/task-progress-night add <work>   put work in the queue
/task-progress-night list         show it (drop <n>, clear)
/task-progress-night start        begin now
/task-progress-night late         begin in the last 90 minutes of the 5-hour window
/task-progress-night stop         stop; the turn at work finishes
```

The pane has buttons for start, late and stop. Only your own typing or press starts a shift.

- The next item goes out when the session was idle for 20 seconds, no agent or background command runs and the prompt box is empty.
- It stops when you type a prompt or press Esc, on an error, a question or a permission dialog, or when the conversation is resumed, cleared, branched or rewound. An item is never tried again.
- Items are not your own turns: the automation level and its gate hold as they are. A change on production is refused, not asked, when `prodPattern` is set.
- Limits: `nightMaxItems` (5), `nightMaxFiveHour` (80%), `nightMaxSevenDay` (85%). At the 5-hour limit it waits for the reset. At the 7-day limit, or without a quota reading, it stops.
- After a reset it needs a new quota figure. An idle session may not get one; the shift then stops after 15 minutes and says so.
- A shift does not survive a restart of Claude Code; the queue does, if you resume.
- The card at the end shows each item (`✓` done, `✗` not or not wholly done, `○` not started) and what the shift used. The cost is an estimate, and the quota points are the whole account's.

## Council (v0.25.0)

`Hội đồng (3 agent)` in the `Plan` tab, or `/task-progress-council [path]`, asks three agents to review a plan. Without a path it reads the plan the session follows.

- `Phá hoại` looks for what fails, `Tối giản` for what can go, `Vận hành` for rollout, rollback and data.
- They run on Sonnet with Read, Grep and Glob only, at most 25 turns each. This spends tokens, and only your press or your typed command starts them.
- The pane shows each vote (`ổn`, `cần sửa`, `dừng`) and up to 8 points, those raised by several members first. Press a point to put a question about it in the prompt box; nothing is sent.
- Their reports stay out of the main conversation. A member that fails, takes more than 10 minutes or does not answer in the asked form is a lost vote, never a yes.

## Replay (v0.25.0)

Watch a day or a month of work light the castle again.

- Press `Hôm nay` or `Tháng này` in the tab `Đất`, or in `Việc` while its list is empty; or run `/task-progress-chronicle day` or `month`. It plays for about 20 seconds, with the date and totals under the painting. Press again to stop. In a low pane the buttons need spare rows; the commands always work.
- `Xuất GIF` (or `/task-progress-chronicle gif`) writes the replay being played, or else the month, to `~/Pictures/task-progress/`, or to `~/task-progress-chronicle/` if there is no Pictures folder.

It needs `python3`; the GIF also needs Pillow. It reads the session logs on your machine and keeps a small private index, `chronicle.index`, in `task-progress/` under your Claude config folder. Nothing is sent anywhere. The GIF holds only dates and counts.

By hand: `python3 tools/chronicle.py gif --range day --out day.gif`

## Task board (v0.19.0)

With `flowCommand` set, the pane has a tab `Luồng`: one row per task over all sessions and repositories, under whose turn it is (`Cần bạn`, `Chờ người khác`, `Đang làm`). Tasks whose code has landed fold into one row, `Đã vào master`, that a press unfolds. Each row has one dash per step in its `trail` (up to 8), with the current one lit; without a `trail`, five dashes lit up to `step`. Empty by default, and then the pane has no such tab. The board scrolls with the wheel, and a task opens where it stands.

- **A press on a task** opens its steps, what looks off, and three buttons. `Điền bước kế` puts the next step in the prompt box and never sends it; a draft of yours stays. `Copy link MR` copies the request links. `Đã xong` marks the task done in the script's own state; `Hoàn tác` takes it back.
- **Opening screen:** a session without tasks shows `Tin mới` (what changed since the last working day) and `Đang kẹt` (tasks that do not move) in the tab `Việc`. They give way to the session's first task.
- **Session name:** when the session edited a repository whose branch belongs to a task on the board, the next prompt names the session after that task. A name you gave with `/rename` stays.

The mod only draws; the script decides what a task and a step are. It is called as:

| Call | Meaning |
|---|---|
| `flowCommand --cached` | Print the last board at once, without reading any source |
| `flowCommand` | Print the board, at the start and every 2 minutes per session; reading the sources less often is up to the script |
| `flowCommand --done KEY`, `--undo KEY` | Mark a task done or take that back, then print the board |
| `flowCommand --watch` | Standard input has the `[{ "key", "label", "args" }]` a watch just started with; print the board |

It prints one JSON object. Times are epoch milliseconds, `step` is 1 to 5 (0 when unknown or not begun), `group` is `you`, `other`, `work`, `done` or `landed`, and a step's `state` is `done`, `now`, `todo` or `skipped`:

```json
{ "v": 1, "at": 1700000000000, "problem": "",
  "counts": { "todo": 1, "done": 4 },
  "news": { "since": "since 17:00", "items": [{ "title": "Price tag", "text": "!4 merged into master", "when": "17:24" }] },
  "built": [{ "key": "old-tag", "title": "Remove the old tag", "at": 1699900000000, "link": "https://git.example/3" }],
  "tasks": [{ "key": "price-tag", "name": "price-tag", "title": "Show the price tag", "issue": "T-1",
    "step": 3, "group": "you", "since": 1699990000000, "status": "On test, not in master", "isStuck": false,
    "trail": [{ "name": "Work", "state": "done", "text": "api", "when": "21/12" }],
    "notes": [], "links": ["https://git.example/4"], "prompt": "Check price-tag on test", "branches": ["feat/price-tag"] }] }
```

The script may know more than the code hosts do: a task that has no branch yet, one that waits for your approval, or a merge whose image is not built. It then says so in `group`, `status` and `trail`; the mod draws whatever steps it is given.

`built` is optional: the tasks that reached production this month, each a house in the painting. A key that is new in it since the session's first read gets fireworks (more than 3 at once count as history).

`problem` says which source failed. A script that fails or prints anything else leaves the last board in place with the reason beside the tabs.

## Band above the prompt (v0.12.0)

- `◆ chờ bạn: B·name (quyền, 3m) · …` — other sessions, of every account in `accounts`, waiting for you: `quyền` = a permission dialog, `trả lời` = idle with a question, a next step or work left. Longest wait first; what does not fit becomes `+N`. Not in the desktop app (v0.29.0), where the pane beside the chat lists them.
- After `resumeAfterMinutes` idle (default 10, 1-120), while the pane does not show its return card, the band shows what you last asked, the first sentence of Claude's answer and the `next` step Claude gave the progress tool. It hides on your next prompt. Below 60 columns only the first line shows.
- `accounts` (default `~/.claude=A,~/.claude-b=B`): which Claude config directories to read. The session's own directory is always read; each session still writes only into its own.

## Repositories and quota

Under the task list the pane shows the repositories of the running session, and the quota:

```
Repo ─────────────────────────────────────────────────
api-server        dev-search                     1 đổi
web-shop          dev-search-fixes            8 đổi ↑2

Hạn mức ──────────────────────── A 7 ngày reset 2h10m
Context      42%  A 5 giờ      18%  A 7 ngày       84%
B 5 giờ 63%  7 ngày 40%                      12m trước
```

- **Gauges:** context fill and the 5-hour and 7-day quota windows, read from the session usage every 5 seconds. Each has its bar behind it. A figure at 80% or more turns red; the title then says when that window resets. The context reads `–` until the session's first response, and after 30 seconds of failing reads. A window with no reading is left out, and a narrow pane drops the 7-day window first, then the 5-hour one.
- **Other accounts (v0.17.0):** one line per other directory in `accounts`, with how old its figures are. Each session writes its account's windows to `task-progress/account.quota` in its own configuration directory when a response reports them, so an account shows after its first session with this version, and stays when it has none open. A window that has reset since reads `đã reset`; figures older than 7 days are not shown. The own windows are the latest any session of the account wrote.
- **Two desktop apps, two accounts (v0.31.0):** both keep their sessions in `~/.claude`, so the directory does not tell the account. The mod compares the id of the account the session is signed in to with the one in `.claude.json` of each directory in `accounts`; the figures go to the account's own directory and the session gets its label. Without a match the directory decides, as before. Sessions still running an older version go on writing to the wrong one until they are opened again.
- **Repositories:** one line per repository the session or a subagent has edited with `Edit`, `Write`, `NotebookEdit` or `MultiEdit` (shell commands do not count): the repository's name, its branch, `N đổi` changed files (tracked changes and untracked files), `sạch` when clean, `↑a`/`↓b` against its upstream. Up to 3 repositories show; from 4 on, 2 show and `và N repo khác` counts the rest. Status is read every 10 seconds with `git --no-optional-locks status`, so it never takes the lock your own git commands need; at most 6 repositories are tracked.
- **In the desktop app (v0.32.0)** the app itself shows the context, the own quota, and the branch and changes of the repository the session runs in. The pane leaves out the context and the repositories, and shows the quota only to compare accounts: all in one row, the own one's label in bold, with the time to the reset at 80% or more and the age of figures older than an hour.
- **Toasts:** `ctx 82% · consider /compact` once per crossing of 80% (re-armed below 70%), and `5h limit 91% · resets in 40m` once per window at 90%. Option `isContextWarningOn` (default on) turns both off.

## Plan view

For a run that follows a long Markdown plan, the pane can show the plan instead of the todo list. A `Plan` tab appears once the session reads, edits or writes a `.md` file in a `plan` or `plans` directory, or after `/task-progress-plan <absolute path to a .md file>`. Every such file the main session touches is tracked (in order of first touch, at most 10, the one touched least recently dropped first) and becomes a phase of one merged plan: a plan with one phase shows as one phase named after it, a plan with several `##` phases adds them as `<plan title>: <phase>` (only when two or more plans have been read; one plan shows its phases as written); the header names the plan, or `N plans`. `/task-progress-plan <path>` replaces the list with that one file and pins it (touches add nothing until `/task-progress-plan off`, which clears the list). A completed `Task N` todo entry marks `Task N` only in the plan the session touched most recently, since numbers repeat across plans. Click the tab, or Tab to it and press Enter; hotkeys are not used.

```
Việc   Plan                   41 / 75, Big plan

✓ Base                                  15 / 15
✓ Gauges                                15 / 15
● Hook & git                            11 / 15
    ✓ 10 việc đã xong
    ✓ Task 41: Hook activity
    ● Task 42: Doing line                 0 / 3
    ○ Task 43: Git
      ↓ 2 mục
○ Centre                                 0 / 15
○ Helper                                 0 / 15
```

- **How the file is read:** a `###` heading with checkboxes under it is a task (done when all its boxes are ticked); a `##` heading with tasks beneath it is a phase; a `---` line ends a `##` section, so tasks after it (as in the plans under `docs/superpowers/plans/`) form one phase named after the plan; boxes directly under a `##` heading are one-line tasks; code fences are ignored. Limits: 1,000,000 characters, 500 tasks, 12 phases; names are cut to 60 characters.
- **Done also when** the session's todo list has a completed entry starting with `Task N` for the task `### Task N: …` (todo entries count for the plan touched most recently only), or when the plan's subagent-driven ledger reports it: for a plan at `<root>/docs/superpowers/plans/<name>.md`, the file `<root>/.superpowers/sdd/<name>/progress.md` with a line `Task N: complete …` (fix-round lines do not count). The ledger is read with the plan, every 5 seconds; tasks it reported stay done after it is removed. The system prompt also asks the model to tick the boxes of the plan it follows.
- **Focus:** the pane opens the phase being worked on (the first with an unfinished task). Press another phase's row to open it instead; a minute after the last press the pane returns to the current one. Finished tasks before the current one collapse into `✓ N việc đã xong`. A plan of one phase named like the plan shows its tasks alone.
- **Refresh:** every tracked file is read every 5 seconds and when the session touches it. A file that cannot be read keeps its last plan.
- **Toast:** `Phase ③ Hook & git done (15/15)`, once per phase; phases already complete when a plan is first read are not announced.

## Completion sound

When every task in the list is completed, a short jingle plays once (`sounds/done.wav`). It uses the first player that works: `afplay` (macOS), then `pw-play`, `paplay`, `aplay`, `ffplay`. Options (`/config` or `pluginConfigs`):

- `isSoundOn` (default on)
- `soundFile`: absolute path to your own audio file instead of the bundled jingle
- `maxSeconds` (default 12, 1-120): a longer clip is cut after this many seconds

## Run from this folder

```
claude --plugin-dir ~/claude-mods/task-progress
```

## Install

```
/plugin install task-progress --marketplace dathdka/claude-code-progess-mod
```
