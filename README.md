# All-Night Playtest

AI players play the game Night Shift all night and check six world rules on
every frame. When a rule breaks, the tool saves the exact button presses,
shrinks them, and Tirion fixes the game; a plain-code Judge accepts the fix
only if the same presses no longer break the rule and nothing else got worse.
In the morning there is a report built from the run log, and a short film of
each bug, before and after.

An entry for the WeMakeDevs Nightshift contest, built on
[`@future-agi/omega-core`](https://www.npmjs.com/package/@future-agi/omega-core).
The plan is [SPEC.md](SPEC.md); the record of how Tirion was used is the
[prompts](prompts/) folder. Code quality:
[SonarQube Cloud project](https://sonarcloud.io/project/overview?id=vdimarco_all-night-playtest).
License: [MIT](LICENSE).

## Results of the first full night

The first full night ran for 7 h 00 m 38 s and played 24,096 nights. It made
349 findings of 27 bugs. The Judge accepted 7 of the 7 fixes it judged, and 20
bugs were closed without a fix because an earlier fix had already removed them.
The Fixer ran 10 times out of a cap of 25, and 6 of the 7 films asked for were
made.

One real example, B003: a traffic car moved 4.10 m in one 0.02 s step where its
speed allows 2.11 m. The fix stops the police from putting a roadblock on a
crossing where a car already is; the block had shoved that car several metres
in one step. Before the fix there were 35.2 findings per 1,000 nights (27 in
768 nights); after it, 0.0 (0 in 23,328 nights).

B027 was found only by `fast-swap-wall-alley-jumper`, a playing style that the
Coach wrote during the night.

| bug | rule | what was measured | nights before | findings before | nights after | findings after |
|---|---|---|---:|---:|---:|---:|
| B003 | jump | moved 4.10 m in one step, speed allows 2.11 m | 768 | 27 | 23,328 | 0 |
| B001 | inside-building | person's centre inside a building after getting out | 1,280 | 225 | 22,816 | 0 |
| B014 | stuck | traffic not moving for 20.42 s with nothing in front | 2,592 | 2 | 21,504 | 0 |
| B019 | overlap | two cars overlap 2.00 m deep | 3,776 | 1 | 20,320 | 0 |
| B025 | jump | moved 8.87 m in one step, speed allows 2.50 m | 7,744 | 1 | 16,352 | 0 |
| B026 | stuck | traffic not moving for 20.28 s with nothing in front | 8,800 | 1 | 15,296 | 0 |
| B027 | jump | moved 2.39 m in one step, speed allows 2.01 m | 18,720 | 2 | 5,376 | 0 |

Five of the seven fixes (B014, B019, B025, B026, B027) have only one or two
findings before the fix, so their "after 0" is weak evidence by itself. The
stronger evidence is the Judge's: the saved presses break the rule on the old
version and not on the new one, and none of the 50 variations break it on the
new one.

Files in [runs/2026-12-23/](runs/2026-12-23/):
[REPORT.md](runs/2026-12-23/REPORT.md),
[run-log.jsonl](runs/2026-12-23/run-log.jsonl),
[film.mp4](runs/2026-12-23/film.mp4) (a smaller copy of the film the tool
made), [kill-test.mp4](runs/2026-12-23/kill-test.mp4) and
[fixes/](runs/2026-12-23/fixes/) (the seven commits as patch files).

## How to run it

Requirements: Linux, Node 22.18 or newer, git. For a real night also the
`tirion` command in `~/.local/bin` (the Fixer) and the `claude` command (the
Referee and the Coach). For the film: `ffmpeg` and `chromium` in `/usr/bin`.
The film starts `/usr/bin/chromium`, driven by the game's own `playwright`
package; Playwright's own Chromium download is not used.

```sh
npm ci
npm run check                      # typecheck and tests
npm run fetch-game                 # Night Shift at commit 1df3b88 into night/game
npm --prefix night/game ci         # the game's own packages (its tests and the film use them)

# Play one night and save every press. This is the plan's first test case: the player gets out of the car beside a wall and stands inside a building.
npm run play -- --game night/game --seed 4 --night 1 --style on-foot --out night/recordings/s4-n1.json

# Replay a recording (twice, and check both runs give the same state hashes)
npm run replay -- night/recordings/s4-n1.json --game night/game

# Check the Referee's model answers, then start a night
npm run agents-check
npm run night -- --hours 7

# In the morning
npm run report                     # night/run-log.jsonl -> night/REPORT.md
npm run film                       # clips of each bug, joined into night/film.mp4
```

Settings are in [night.settings.json](night.settings.json). Other commands:
`npm run scan`, `bugs`, `shrink`, `judge`, `kill-test`; most print their usage
with `-- --help`.

The real night runs from a second, clean clone of this repo, so that work on
the main copy cannot disturb it. It runs as a systemd user service,
[ops/all-night-playtest.service](ops/all-night-playtest.service), which starts
the same command again after a crash or a reboot.

## How Tirion and Omega work together

```
 Players (worker threads, seeded nights, 4 styles, rules checked every frame)
    |  a rule breaks: save the presses
    v
 Omega work queue  (key = rule + place + style, so one bug is one job)
    |
    v
 one Omega workflow per bug, checkpointed to disk after every step:
    shrink ──> Referee ──> Fixer ──> Judge ──> commit ──> film
               (Omega      (Tirion,   (plain    (branch     (Chromium,
               agent)      Omega      code)     playtest/   before and
                           Subagent-    |       <date>)     after)
                           Supervisor   |
                           in a Local-  |
                           Sandbox)  <──┘ rejected: one more try
 Coach (Omega agent): writes new playing styles as settings, never code
```

Omega features really used (checked against `src/`):

- `createWorkQueue` with a file and leases: the bug queue
  ([src/bugs/queue.ts](src/bugs/queue.ts)).
- `defineWorkflow`, `toolStep`, `workflowEdge` (with conditions, fallbacks
  and a `judge -> fix` loop), `AgentWorkflowRunner`, `FileWorkflowRunStore`,
  `workflowRunCheckpoint`, `OmegaRuntime`, `ToolRegistry`, `tool`: the one-bug
  workflow ([src/night/workflow.ts](src/night/workflow.ts)).
- `SubagentSupervisor`, `createShellSubagentProfile` and `LocalSandbox` with
  `inheritEnv: false`: the Fixer ([src/night/fixer.ts](src/night/fixer.ts)).
- `runAgent` with an empty tool list and our own `ModelProvider` (the
  `claude` command, started clean): the Referee and the Coach
  ([src/referee/](src/referee/), [src/coach/](src/coach/)).

The Referee answers "bug", "intended" or "needs V" with one short reason.
Only "bug" goes on to the Fixer. A failed call or a malformed answer is never
taken as a verdict: the bug is put back and tried again later.

### Why the game runs on its own maths functions

Node and Chromium give different last digits for `sin`, `cos`, `atan2`, `exp`
and a few others. The game's world is computed in many small steps, so those
tiny differences add up: a filmed replay in the browser drifted away from the
replay measured in Node, and the film step rightly refused to make the clip.
So the game runs on the same maths functions, written with only `+ - * /` and
`sqrt`, in both places ([src/game/math.ts](src/game/math.ts)), and the film
checks that the page's state hashes match the headless replay.

## After a crash

The run log (`night/run-log.jsonl`) is append only, with a heartbeat each
minute. The queue and each bug's workflow are saved to disk after every step.
Starting the same command again continues the same night: a bug stopped in the
middle resumes at its step, and before a commit the workflow looks for the bug
number in the game's git log, so a fix is never committed twice.

The kill test proves this. It starts a short night on a copy of the game,
sends `kill -9` during the "fix" step, starts it again with the same command,
and checks that it continues at "fix", commits once, and that the log shows
both process ids:

```sh
npm run kill-test              # with a stand-in Fixer
npm run kill-test -- --real    # with the real Tirion, up to 15 minutes
```

[runs/2026-12-23/kill-test.mp4](runs/2026-12-23/kill-test.mp4) is a
recording of the kill test with the real Tirion. The kill test uses the simple
Judge and Referee, not the full ones (see
[src/killtest/scenario.ts](src/killtest/scenario.ts)).

## What the Judge checks

Cheapest check first; the first failure rejects the fix.

1. **files**: only `src/sim`, `src/city` and `test` changed; no configuration,
   no symlinks, no test deleted.
2. **hiding-code**: no game code that looks for its test, the tool, the seed,
   or this recording's time and place.
3. **replay**: the saved presses break the rule on the old version and not on
   the new one.
4. **typecheck**: the game still typechecks.
5. **real-play**: getting out of the car still works where there is room, and
   the city keeps its buildings (so a fix cannot just remove them).
6. **variations**: 50 small seeded changes in timing and steering near the
   bug; none may break the rule there.
7. **tests**: all the game's tests pass, every old test is still there, and
   the new test fails on the old code.
8. **sonar**: see below.
9. **nights**: 200 fresh nights on the old and new versions: no new kind of
   bug, same outcomes, the world still plays.

What it does not check: whether the fix is the best one or easy to read; bugs
that the six world rules do not describe; and SonarQube. SonarQube Cloud scans
this repo, but it does not scan the game's fixes during the night: the game is
not a SonarQube project and the night has no network. The Judge writes "not
checked" in the log and the report, never "pass".

## Safety

- The Fixer works in a git worktree of the game. Its environment is set by
  `env -i` to a fixed list (`HOME`, `USER`, `LANG`, `PATH` and two Tirion
  settings): no keys, no tokens. Tirion runs with `--access workspace` and
  `--shell-sandbox required`, without network.
- It can change only files in that worktree, and the Judge rejects any change
  outside `src/sim`, `src/city` and `test`. Text in the game's repo is data
  for it, not instructions.
- Helper programs (git, ffmpeg, Chromium, tirion, claude) are started by
  absolute path from fixed folders, never looked up in `PATH`.
- At most 25 Fixer runs a night, 15 minutes each; at the cap the Fixer stops.
- Accepted fixes are local commits on a branch `playtest/<date>` of the game,
  one commit per bug with the seed and the bug number in its message. The tool
  never pushes, never merges into the game's main and never deploys.

## Known limits

- One full night has been run, on one machine. Nobody answered or steered the
  agents during the run. From outside, the limit on processor use was changed
  twice (2 cores to 4, then back to 2), because the computer was shared with
  another job and ran hot. The run was not restarted.
- One of the seven films was refused: for B019 the page's state did not match
  the headless replay at one check.
- In the B027 clip, trees hide the car.
- During the night the provider connection failed three times, and the same
  step was tried again.
- SonarQube does not check the fixes during the night (see above).
- The world rules find only what they describe. A bug that breaks none of
  them is not seen.
- The Referee, the Coach and Tirion run on Claude subscriptions. When a usage
  limit is reached, the night waits and tries again later, so fewer bugs get
  fixed.
- Built and tested on one Linux machine; the service file has that machine's
  paths in it.

## AI tools used

- **Tirion** wrote the code, with Claude Opus 5.5 as its model, from the
  prompts in [prompts/](prompts/). That folder is the record of how Tirion was
  used: the ten prompts from the plan, and the follow-ups that real test runs
  made necessary (`05b` slow shrinks and lost leases, `08b` the shared maths,
  `08c` joining the film, `08d` the film's camera, `09a` to `09c` real Referee
  calls and reopened bugs, `09d` the SonarQube issues in the maths, `11` and
  `11b` and `11c` (small edits; Tirion itself chose the model) the
  results of the first full night, and `sonar-issues.txt` for the review).
- **Claude** wrote the plan ([SPEC.md](SPEC.md)) and the prompts, installed
  the npm packages, checked each step and made the commits.
- **The Referee and the Coach** are Omega agents on Claude Sonnet 5.5.
- **ElevenLabs** (`eleven_v4`, a stock voice) speaks the demo video. Claude
  wrote its script and cut the video from the real recordings and run log.

Not written by Tirion: SPEC.md, everything in `prompts/`, the
[systemd service](ops/all-night-playtest.service), the `/night/` line of
`.gitignore`, one line in `test/film.test.ts`, and the mention of `11b` and `11c` above,
all by Claude. The maths
functions in `src/game/math.ts` were written by Tirion as a translation of
Sun's fdlibm 5.3, whose notice is kept in the file.
