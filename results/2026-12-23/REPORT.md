# Night report

Built from night/run-log.jsonl only.

## Summary

The run went for 7h 00m 38s and stopped (time-over). 24096 nights were played, with 349 findings of 27 bugs. 7 fixed, 20 closed without a fix and 0 still open; the Fixer ran 10 times and the Judge accepted 7 of 7 fixes it judged. Of 7 films asked for, 6 were made.

## Run

- Start: 2026-12-23T04:00:02.208Z
- End: 2026-12-23T11:00:40.362Z (stopped: time-over)
- Length: 7h 00m 38s
- Longest gap between heartbeats: 1m 00s (2026-12-23T06:07:02.546Z to 2026-12-23T06:08:02.643Z)

## Processes

| pid | process | first line | last line | ended |
|---:|---|---|---|---|
| 55888 | night | 2026-12-23T04:00:02.208Z | 2026-12-23T11:00:40.362Z | stopped (time-over) |
| 2041835 | film of B001, B003, B014, B019, B025, B026, B027 | 2026-12-23T11:02:07.628Z | 2026-12-23T11:07:14.909Z | finished |

## Nights played

- Total: 24096
- careful: 4491
- clumsy: 4491
- fast-swap-wall-alley-jumper: 1131
- fast-wall-exit-grinder: 1798
- on-foot: 4488
- random: 4490
- slow-wall-pinned-random-exits: 308
- wall-hugging-chaos: 2899

## Findings per rule

| rule | findings | bugs |
|---|---:|---:|
| inside-building | 248 | 3 |
| jump | 89 | 14 |
| overlap | 3 | 3 |
| stuck | 9 | 7 |

## Bugs

27 bugs: 7 fixed, 20 already-fixed.

| bug | status | rule | seed and night | found | measured | commit | film |
|---|---|---|---|---|---|---|---|
| B001 | fixed | inside-building | seed 1, night 1, random | 225× | 0.25 s: person centre inside building x 214.5..229.0, z 17.0..36.0 | ab5c3d43fedaa66fec280f14848c0517c57a56cf | night/bugs/B001/film/B001-clip.mp4 |
| B002 | already-fixed | inside-building | seed 1, night 2, on-foot | 21× | 0.97 s: person centre inside building x 365.0..403.0, z -21.0..-3.0 (before shrinking) | none | none |
| B003 | fixed | jump | seed 1, night 5, careful | 27× | 0.02 s: moved 4.10 m in one step, speed allows 2.11 m | 32efa3a693886a0e30d23364e88de851e8ff6243 | night/bugs/B003/film/B003-clip.mp4 |
| B004 | already-fixed | jump | seed 1, night 5, clumsy | 20× | 0.02 s: moved 4.10 m in one step, speed allows 2.10 m (before shrinking) | none | none |
| B005 | already-fixed | jump | seed 2, night 5, on-foot | 2× | 0.02 s: moved 4.15 m in one step, speed allows 2.09 m (before shrinking) | none | none |
| B006 | already-fixed | jump | seed 2, night 6, clumsy | 2× | 0.02 s: moved 4.15 m in one step, speed allows 2.10 m (before shrinking) | none | none |
| B007 | already-fixed | stuck | seed 2, night 6, clumsy | 1× | 27.45 s: traffic not moving with nothing in front (before shrinking) | none | none |
| B008 | already-fixed | jump | seed 3, night 3, careful | 3× | 0.02 s: moved 3.59 m in one step, speed allows 2.00 m (before shrinking) | none | none |
| B009 | already-fixed | stuck | seed 3, night 7, clumsy | 1× | 25.43 s: traffic not moving with nothing in front (before shrinking) | none | none |
| B010 | already-fixed | jump | seed 3, night 9, on-foot | 19× | 0.02 s: moved 2.18 m in one step, speed allows 2.18 m (before shrinking) | none | none |
| B011 | already-fixed | jump | seed 3, night 10, careful | 2× | 0.02 s: moved 4.15 m in one step, speed allows 2.10 m (before shrinking) | none | none |
| B012 | already-fixed | jump | seed 5, night 6, on-foot | 1× | 0.02 s: moved 3.96 m in one step, speed allows 2.10 m (before shrinking) | none | none |
| B013 | already-fixed | jump | seed 5, night 7, careful | 4× | 0.02 s: moved 3.92 m in one step, speed allows 2.10 m (before shrinking) | none | none |
| B014 | fixed | stuck | seed 6, night 8, careful | 2× | 20.42 s: traffic not moving with nothing in front | 377a726b1a7295aba45ad302644422ae0204cd6a | night/bugs/B014/film/B014-clip.mp4 |
| B015 | already-fixed | inside-building | seed 8, night 5, clumsy | 2× | 0.27 s: person centre inside building x 446.5..461.0, z -41.0..-22.0 (before shrinking) | none | none |
| B016 | already-fixed | jump | seed 8, night 7, clumsy | 3× | 0.02 s: moved 2.52 m in one step, speed allows 2.11 m (before shrinking) | none | none |
| B017 | already-fixed | stuck | seed 10, night 10, on-foot | 2× | 40.48 s: traffic not moving with nothing in front (before shrinking) | none | none |
| B018 | already-fixed | overlap | seed 13, night 9, on-foot | 1× | 0.53 s: capsules overlap 2.00 m deep at first (before shrinking) | none | none |
| B019 | fixed | overlap | seed 15, night 8, careful | 1× | 0.5 s: capsules overlap 2.00 m deep at first | b79b06554f25c58088d7e9b80671ed4d1fe486d1 | not filmed (not-made: After: the page's state hash differs from the headless replay at step 2885 (32df5e0f402f128d vs missing)) |
| B020 | already-fixed | stuck | seed 15, night 10, careful | 1× | 25.75 s: traffic not moving with nothing in front (before shrinking) | none | none |
| B021 | already-fixed | jump | seed 16, night 4, careful | 2× | 0.02 s: moved 3.50 m in one step, speed allows 2.29 m (before shrinking) | none | none |
| B022 | already-fixed | jump | seed 19, night 4, on-foot | 1× | 0.02 s: moved 6.31 m in one step, speed allows 2.01 m (before shrinking) | none | none |
| B023 | already-fixed | overlap | seed 58, night 8, clumsy | 1× | 0.68 s: capsules overlap 2.00 m deep at first (before shrinking) | none | none |
| B024 | already-fixed | stuck | seed 59, night 8, careful | 1× | 31.18 s: traffic not moving with nothing in front (before shrinking) | none | none |
| B025 | fixed | jump | seed 166, night 2, clumsy | 1× | 0.02 s: moved 8.87 m in one step, speed allows 2.50 m | 5f01eae1fa968afa45b8a86a3be067932b75f4e2 | night/bugs/B025/film/B025-clip.mp4 |
| B026 | fixed | stuck | seed 189, night 7, clumsy | 1× | 20.28 s: traffic not moving with nothing in front | e0631b6762f92f9ea0c91019dd9d7756e6406983 | night/bugs/B026/film/B026-clip.mp4 |
| B027 | fixed | jump | seed 25, night 9, fast-swap-wall-alley-jumper | 2× | 0.02 s: moved 2.39 m in one step, speed allows 2.01 m | 58091bd2860210d6361750f99a5962ea9bec7f87 | night/bugs/B027/film/B027-clip.mp4 |

## Work on each bug

The Judge's full numbers are in the log.

### B001 (fixed)

- Referee: bug: The person's centre was measured inside the building footprint (z 17.2 within 17.0..36.0) after getting out; collide() is called, but it still ended up inside, and no code allows this.
- Fixer run B001-r1 attempt 1: done, session sess_9b8b66b23fc57564, 75 s
- Judge: accepted: all 9 checks passed; SonarQube was NOT checked (breaks the old version: yes; findings on the new one: 0; variations that broke old / new: 42 / 0 of 50; game tests passed: 49; fresh nights on each version: 200)

### B002 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B003 (fixed)

- Referee: bug: Traffic car 1 moved 4.10 m in one 0.02 s step where 2.11 m was allowed; recycle teleports would be much larger, so this is an unexplained position jump.
- Fixer run B003-r1 attempt 1: done, session sess_18d8458dd0812a95, 114 s
- Judge: accepted: all 9 checks passed; SonarQube was NOT checked (breaks the old version: yes; findings on the new one: 0; variations that broke old / new: 18 / 0 of 50; game tests passed: 48; fresh nights on each version: 200)

### B004 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B005 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B006 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B007 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B008 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B009 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B010 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B011 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B012 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B013 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B014 (fixed)

- Referee: bug: Traffic 21 sat nearly still for over 20 s with open road ahead, and the shown code has no deliberate wait that would explain it.
- Fixer run B014-r1 attempt 1: done, session sess_e7858f458e612619, 112 s
- Judge: accepted: all 9 checks passed; SonarQube was NOT checked (breaks the old version: yes; findings on the new one: 0; variations that broke old / new: 13 / 0 of 50; game tests passed: 50; fresh nights on each version: 200)

### B015 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B016 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B017 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B018 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B019 (fixed)

- Referee: bug: Two cars' capsules overlapped 2 m deep right after spawning at a crossing; the driver code shows nothing that allows cars to overlap, so the rule was broken.
- Fixer run B019-r1 attempt 1: done, session sess_7df7033429c58815, 67 s
- Judge: accepted: all 9 checks passed; SonarQube was NOT checked (breaks the old version: yes; findings on the new one: 0; variations that broke old / new: 17 / 0 of 50; game tests passed: 51; fresh nights on each version: 200)

### B020 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B021 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B022 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B023 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B024 (already-fixed)

- Referee: not asked
- Fixer runs: none
- Judge: not judged

### B025 (fixed)

- Referee: bug: Police car teleported 8.87 m in one 0.02 s step against a wall; the driver code only steers or reverses and never repositions, so this is a real position jump.
- Fixer run B025-r1 attempt 1: done, session sess_93642e8dbe4c1c0a, 146 s
- Judge: accepted: all 9 checks passed; SonarQube was NOT checked (breaks the old version: yes; findings on the new one: 0; variations that broke old / new: 23 / 0 of 50; game tests passed: 52; fresh nights on each version: 200)

### B026 (fixed)

- Referee: bug: Traffic 12 sat motionless for over 20 s on open road with nothing ahead; the shown code has no rule that deliberately holds traffic still there.
- Fixer run B026-r1 attempt 1: done, session sess_8dd5725333c509cf, 113 s
- Judge: accepted: all 9 checks passed; SonarQube was NOT checked (breaks the old version: yes; findings on the new one: 0; variations that broke old / new: 27 / 0 of 50; game tests passed: 53; fresh nights on each version: 200)

### B027 (fixed)

- Referee: bug: The car moved 2.39 m in one step while nearly still (0.4 m/s), exceeding the 2.01 m allowed; the collision code only pushes cars out of buildings and doesn't explain a deliberate teleport.
- Fixer run B027-r1 attempt 1: unavailable, session sess_308a7d9b706c5bcf, 31 s
- Fixer run B027-r2 attempt 1: unavailable, session sess_dc7e4ecf2d962fbc, 30 s
- Fixer run B027-r3 attempt 1: unavailable, session sess_6435328bd0679c6c, 30 s
- Fixer run B027-r4 attempt 1: done, session sess_c7a84f802231bbc6, 352 s
- Judge: accepted: all 9 checks passed; SonarQube was NOT checked (breaks the old version: yes; findings on the new one: 0; variations that broke old / new: 48 / 0 of 50; game tests passed: 54; fresh nights on each version: 200)

## After the close

- B002: closed as already fixed (by ab5c3d43feda); not seen again in 22816 nights
- B004: closed as already fixed (by 32efa3a69388); not seen again in 22816 nights
- B010: closed as already fixed (by 32efa3a69388); not seen again in 22816 nights
- B013: closed as already fixed (by 32efa3a69388); not seen again in 22816 nights
- B008: closed as already fixed (by 32efa3a69388); not seen again in 22816 nights
- B016: closed as already fixed (by 32efa3a69388); not seen again in 22784 nights
- B005: closed as already fixed (by 32efa3a69388); not seen again in 22784 nights
- B006: closed as already fixed (by 32efa3a69388); not seen again in 22784 nights
- B011: closed as already fixed (by 32efa3a69388); not seen again in 22784 nights
- B015: closed as already fixed (by ab5c3d43feda); not seen again in 21504 nights
- B017: closed as already fixed (by 32efa3a69388); not seen again in 21504 nights
- B021: closed as already fixed (by 32efa3a69388); not seen again in 21504 nights
- B007: closed as already fixed (by 32efa3a69388); not seen again in 21504 nights
- B009: closed as already fixed (by 32efa3a69388); not seen again in 21504 nights
- B012: closed as already fixed (by 32efa3a69388); not seen again in 21472 nights
- B018: closed as already fixed (by ab5c3d43feda); not seen again in 21472 nights
- B020: closed as already fixed (by 32efa3a69388); not seen again in 20320 nights
- B022: closed as already fixed (by 32efa3a69388); not seen again in 20320 nights
- B023: closed as already fixed (by b79b06554f25); not seen again in 20320 nights
- B024: closed as already fixed (by 377a726b1a72); not seen again in 20288 nights

## Findings per 1,000 nights, before and after each fix

| fix | commit | nights before | findings before | per 1,000 | nights after | findings after | per 1,000 | findings on a version with no play line |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| B003 | 32efa3a69388 | 768 | 27 | 35.2 | 23328 | 0 | 0.0 | 0 |
| B001 | ab5c3d43feda | 1280 | 225 | 175.8 | 22816 | 0 | 0.0 | 0 |
| B014 | 377a726b1a72 | 2592 | 2 | 0.8 | 21504 | 0 | 0.0 | 0 |
| B019 | b79b06554f25 | 3776 | 1 | 0.3 | 20320 | 0 | 0.0 | 0 |
| B025 | 5f01eae1fa96 | 7744 | 1 | 0.1 | 16352 | 0 | 0.0 | 0 |
| B026 | e0631b6762f9 | 8800 | 1 | 0.1 | 15296 | 0 | 0.0 | 0 |
| B027 | 58091bd28602 | 18720 | 2 | 0.1 | 5376 | 0 | 0.0 | 0 |

## Fixer runs

- night of 2026-12-23: Fixer runs 10 of 25; cap not reached; provider not there 3 times, 0 of them a usage limit

## Rejected

Nothing was rejected.

## Not checked

- B003: SonarQube was not checked on the fix (accepted)
- B001: SonarQube was not checked on the fix (accepted)
- B014: SonarQube was not checked on the fix (accepted)
- B019: SonarQube was not checked on the fix (accepted)
- B025: SonarQube was not checked on the fix (accepted)
- B026: SonarQube was not checked on the fix (accepted)
- B027: SonarQube was not checked on the fix (accepted)
- B019: the film was not made (not-made: After: the page's state hash differs from the headless replay at step 2885 (32df5e0f402f128d vs missing))
