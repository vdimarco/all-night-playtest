Prompt 2 of 10 from SPEC.md: build the Players, the world rules and exact replay. Plain code only, no AI calls and no Omega yet.

Facts about the game (clone at night/game, read it, never change it):
- The simulation is src/sim, src/city and src/core, plain TypeScript with no graphics. Imports have mixed endings ("./car" and "../city/city.js"), so Node cannot run it directly. Bundle src/sim/game.ts plus what you need from src/city, src/sim/driver.ts and src/core with esbuild into one ES module per game checkout, cached by content hash in a scratch folder, then import it. The loader takes a checkout folder, because later the Judge loads an old and a new version side by side.
- A night: generateCity(seed); newCampaign() with campaign.night set; new Game(city, campaign); selectJob(game.jobs[k].id); then game.step(1/60, input) until game.over. The Game changes the city object, so make a new city for each run. Input is { throttle, steer, handbrake, swap, exit }. swap and exit are taps, true for one step.
- The default dispatcher is scripted, seeded and synchronous. Do not pass another one: a remote dispatcher answers late and breaks replay.
- game.events grows until someone empties it. Empty it every step, as the page does.
- In the page, the renderer calls game.pedestrianHit. The simulation has no pedestrians, so headless runs never call it.
- buildingAt(city, p, pad) finds a building at a point. The city only holds a window of blocks round the player, and Traffic.recycle moves far-away traffic cars on purpose when the window moves. Those moves are not bugs, so the "no jumps" rule must not report them. The same goes for changing between car and person on exit and enter.
- test/game.test.ts shows how to drive a night with the game's own Driver.

Build:
1. Recording: a JSON format with format version, game commit, seed, night, job index, step length, style name and settings, and the run-length encoded inputs. Round throttle and steer before they are used, so the saved inputs are exactly the inputs played.
2. Four styles, each driven by a settings object and its own seeded random numbers, never Math.random: careful, clumsy, on foot, random. All four should sometimes get out and back in. The on-foot style gets out often, also right beside walls and in alleys. Keep the settings in one typed schema with ranges, because the Coach will write new ones later.
3. World rules, checked every step, one small pure module per rule, returning findings { rule, step, time, seconds it lasted, who (player car, person, parked, police n, traffic n), position, detail }:
   - inside-building: the centre of a car or person inside a building rect for longer than a brief contact
   - jump: moved further in one step than its speed allows
   - overlap: two cars deeply overlapping for a while, using the car's real size
   - stuck: a police unit in a moving mode, or a traffic car with nothing in front of it, not moving for a long time
   - endless-night: the night does not end within a limit, though the player is trying to finish it
   - not-a-number: any non-finite value in the state of a car, person, heat, budget or timer
   Put every limit in one file with a comment saying why it has that value. Do not tune a limit to hide findings. Aim for few false alarms and say which findings you are unsure about.
4. A state hash (positions, velocities, headings, phase, heat, unit list) taken at regular steps, and replay(recording, checkout) that plays the saved inputs and returns the hashes and findings. Rule 7: the same inputs give the same hashes and findings.
5. A command line: `npm run play -- --game night/game --seed 4 --night 1 --style on-foot --out FILE` and `npm run replay -- FILE --game night/game`. Also a scan option over many seeds and nights that prints findings per rule and speed in nights per second. Use worker threads for the scan, with a --workers option that defaults to 4.

Known case: a planning probe saw that on seed 4, night 1, getting out beside a wall leaves the person inside a building for about 1.2 s (it saw it at 219.9 s, with presses we do not have). Write a test that finds a person inside a building on seed 4, night 1 and replays it to the same finding and hashes. If the styles do not reach it, search harder with the on-foot style. Report honestly what you measure. Never write the probe's numbers into code or tests as if they were ours.

Tests that need the game must work in CI, where night/game does not exist. Make a small script that fetches the game at commit 1df3b88 from https://github.com/vdimarco/neon-shift (public) into night/game if it is missing, and have CI run it before the tests.

The shell has no network access and the packages you need are installed. Write the fetch script, but it will be tested by CI, not by you.

Keep functions small. Do not commit or push. Run `npm run check` at the end, then a scan of 60 nights across all styles, and report the real output: nights per second, findings per rule, and the file name of the recording for the known case.
