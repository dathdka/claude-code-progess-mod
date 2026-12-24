# Castle moments (v0.24.0)

The user asked for the effects that need no new painting and left the decisions to Claude (2026-12-24). In scope: 1 Erdtree ray, 2 awakening, 3 foe bar, 4 burning tree, 6 storm. Out of scope: 5 dragons, 7 wagons, 8 real-time sky (all need art).

## Rules every effect follows

- A cell of the terminal shows one picture. A tile is therefore opaque: it paints the ground and **everything** that reaches into it. No transparent overlays.
- All pictures of one drawing stay under 2 MiB. The awakening is one tile that replaces all the others, at half resolution when the pane is too large for it.
- The runtime has no JIT: a loop over every pixel is slow, copying arrays is fast. Big pictures (the awakening, the clouds, the titles) are worked out once and a frame only puts them together. The awakening's is made a row of cells at a time before the show begins, from what stands in the painting at that moment; after a reload or in a pane of another size the show ends.
- At rest nothing new is mounted and the frame loop stops.
- Motion off or reduced: no shows, leaves, rain or lightning. The storm's dark sky and the foe bar stay, as still states.
- Only while the window has the focus. A show due while it has not waits, up to an hour.
- Ghostty and kitty only, as with the lights.

## Shows (one at a time)

| Show | When | What | Length |
|---|---|---|---|
| `ray` | A task of the session's list is newly done | Sparks fly from the tree to the window that lights, which flares. With no new window (long lists) they go to the next one, which glows and dims | 1.7 s |
| `felled` | A phase of 2+ tasks is newly done, with others left | Dark band with `CƯỜNG ĐỊCH ĐÃ GỤC` | 3 s |
| `awaken` | The whole list of 3+ tasks is newly done | The tree flares, rays turn, a golden wave crosses the castle and lights the windows it passes, leaves rain, `ĐẠI NGHIỆP HOÀN THÀNH` | 5.2 s |
| `fireworks` | As before | As before | 4 s |

Order when several are due: ray, felled, awaken, fireworks; an awakening drops the ray and the felled that wait. Rays that wait merge into one, from the first `from` to the last `to`. The first list a load sees is a silent baseline; tasks are told apart by label, as ids are places in the list.

## States

- **Foe bar:** with 2+ phases (of the plan, else the list's parents) the phase at work is the foe, its health the tasks left. The bar is painted at the painting's foot. Its name and count stand in the blank row under the painting, so no row moves. A hit flashes white, leaves a gold trail and drains. A dead foe stays 4.5 s at zero, under its title, then the next one's bar fills.
- **Burning tree:** leaves fall beside the castle by the session's cost over the last minute: 4, 9 or 18 a side from above $0, $0.3 and $1 a minute. No cost, no leaves. From 80% of the 5-hour quota they are embers. The thresholds are guesses to tune.
- **Storm:** a test command that failed darkens the sky on both sides, with rain and lightning for 45 s, then stands still. A test command that passes clears it; so do 30 minutes. A verdict needs a known test runner **and** its summary line, or a failing exit code. A passed summary with a failing exit code is a failure when the runner is the last command, else no verdict. Text in quotes and here-documents is not a command. Anything else changes nothing.

## Where things live

`show.ts` which show and how long; `ray.ts`, `awaken.ts`, `banner.ts`, `sky.ts` (leaves, storm), `foe.ts` the painting; `verdict.ts` test output; `burn.ts` cost per minute; `moments.ts` turns events into shows and states; `stage.ts` puts tiles together; `living.ts` runs them. Titles are alpha masks made by `tools/gen-titles.py`.

## Checks

Unit tests per pure module; hook tests through the pane; the budget test with the new tiles over cell sizes; frames rendered offline and looked at; milliseconds a frame.
