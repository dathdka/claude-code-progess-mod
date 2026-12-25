# The knight (v0.26.0)

A knight stands beside the citadel and grows with what the user does. Growth is an investment (every deed counts),
which knight it becomes is partly luck, and every knight raised goes into a collection.

## Rules

**Deeds and essence.** Each deed gives essence, and some feed one of three schools.

| Deed | Essence | School | Counted |
|---|---|---|---|
| Prompt the user typed | 1 | none | each |
| File edited | 1 | Ash | once per file between two prompts |
| Task done | 2 | none | once per task name in a conversation; more than three at once is an old list just read, not work |
| Subagent finished | 3 | Warden | each that ended well |
| Test run passed | 3 | Judge | only when a file was edited since the last one counted |
| Commit | 5 | Ash | `git commit` that succeeded |
| Request merged | 15 | none | `gh pr merge` or `glab mr merge` that succeeded, once per command text |

Nothing is ever taken away. A busy day gives about 350.

**Levels.** Level n to n+1 costs 16·n: level 5 at 160 essence, 12 at 1056, 20 at 3040, 30 at 6960 (about 20 days).

**Contract at level 5.** One line of knights is drawn. School odds: 90% by the shares of the essence that fed each school,
10% even. A typical day feeds Ash four times as much as the others, so its essence counts a quarter in the shares.
Inside a school the line is drawn by rarity: common 60, rare 28, epic 9, legendary 3.

| Line | School | Rarity |
|---|---|---|
| Long Thương | Tro (Ash) | Hiếm |
| Thiên Sứ Gãy Cánh | Phán Quan (Judge) | Sử thi |
| Hóa Thân Cây Vàng | Thống Lĩnh (Warden) | Huyền thoại |

**Stages.** Level 5 = stage 1, 12 = 2, 20 = 3, 30 = 4. Each has its own picture and one new ability. Below level 5 a nameless
knight stands there.

**Seals.** Each level gives one seal of a line, drawn by rarity. Five seals of a line can be spent to choose that line for the
next knight.

**Collection.** One slot per line and stage (12). A knight at level 30 can be sent to the hall; the next one starts at level 1
and keeps seals and collection.

**The dragon.** The last open phase of a list with two phases or more is the dragon's, if it has two tasks or more: it lands beside
the castle, the bar of the foe is its health, each finished task is a strike. Once it has landed it stays until that phase is
done or gone, also when tasks are added. Beaten, it leaves one extra seal, of a rare line or better (all lines of this version
are). Paid once per phase: the phase of a plan for all sessions that follow
the plan, the phase of a list with the tasks it had. The file keeps short hashes of the last 50 phases paid.

**Abilities** only prepare a prompt in the prompt box. Nothing is sent, no permission is widened, and nothing the mod could do
before is locked.

| School | Level 12 | Level 20 | Level 30 |
|---|---|---|---|
| Ash | Rèn: test, lint, then commit what is unfinished | Dọn chiến trường: finish the task under way | Khải hoàn: write up what the branch does for its request |
| Judge | Soi lại: prove each claim of the last answer | Phá thử: tests that try to break the change | Phán quyết: an independent review of the diff |
| Warden | Chia quân: split the open tasks over subagents | Trinh sát: scouts before the next task | Tổng công: the rest of the plan in parallel worktrees |

## Data

One JSON file for all sessions and accounts: `$XDG_DATA_HOME/task-progress/knight.json`, or `~/.local/share/...`. It holds
numbers, line names and dates only: no titles, paths or prompts.

- A session gathers deeds in memory and writes them at the end of a turn, every 30 s, and at the session's end. They leave the
  memory only once the write has landed.
- Two accounts have two configuration directories, and `ifVersion` is atomic only inside one. So a write takes a lock:
  `knight.lock`, created with `ifVersion: 0` (one creator, whoever else writes), holding a random token. Then read, apply, write,
  remove the lock. A lock older than 10 s is stale and may be taken over. No lock after a few tries: the deeds wait for the next
  time.
- A file that is there but cannot be read as a knight is never overwritten. It is read again (it may be half written); if it stays
  so, the pane says it and the session keeps its deeds in memory.
- At each level the last good file is copied to `knight.bak.json`.
- Draws happen inside the locked write, with a seed made there, so one level is drawn once by whichever session reaches it.
- A contract, a new stage, a level and a dragon's seal leave a reveal in the file. Levels and seals are told in one toast. The first session whose window is looked at plays it and takes it
  out, so it is neither missed nor played by every session.

## Painting

- `tools/gen-knights.py` keys the paintings of `tools/art/knight`, scales them to the scene and writes one file per figure:
  rgba, plus a coarse grid per frame of how far each point moves. Weapons and feet stay in the breath.
- The figure is brought to the size of the view once. A frame is then one lookup per pixel by the bend. These layers have a cache
  of their own (figure, view, frame), which a newly lit window or a new house does not empty.
- A tile's finished picture is kept while nothing else moves in it, and a picture equal to the last one sent is not sent again.
- The tile of a blow is wider and has a key of its own: a picture sent before the pane is drawn again would be squeezed.
- The breath takes about 2.4 s: 12 frames, one every 200 ms. A tile that also flickers is kept under both clocks.
- The movement grows away from the shoulder and falls off over a wide band beside a weapon, so that no spear is torn or doubled.
- A strike is ten frames of 100 ms, driven by its own time like the hit of the foe, not by the queue of shows: the figure leans
  and steps toward the castle, a trail of light, sparks. Here the feet move too.
- Only the figure that stands there is read. The figures are painted after the sky and the lights. The knight stands at the left, feet at y 400; the dragon
  at the right. Leaves fall beside them: the left lane moved toward the tree, and the right one is empty while the dragon stands. Some figures are mirrored to face the castle.
- Houses behind them can still be pressed: a house wins over the knight.
- A new stage: a pillar of light, inside which the new figure takes the place of the old one, with a title across the picture.
- The dragon comes out of embers and falls back into them. The awakening of a finished list waits until it has.

## Pane

A fifth tab `Hiệp sĩ`: name, rarity, level bar, essence per school, seals, collection, abilities, buttons.
A press on the knight opens it. The pointer on the knight shows a card. Without a foe
its name, stage and level stand in the row under the painting.

## Not in this version

More lines (each is four pictures and one row in a table), sounds, trading, video.
