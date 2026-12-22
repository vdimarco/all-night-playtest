Prompt 8 of 10 from SPEC.md: the film. Playwright and Chromium come from night/game's own dev dependency "playwright"; ffmpeg is at /usr/bin/ffmpeg. The shell has no network.

For each fixed bug, record the saved presses in the real game page twice, old version and new version, and put them side by side in one clip.
- Serve each checkout with its own vite dev server on a free local port, with no dispatcher address, so the scripted dispatcher runs. Open the page with ?seed=N and a fixed quality (?q=).
- The page exposes window.__nightShift = { game, city, campaign, renderer }. The page's own loop calls game.step(1/60, input) from requestAnimationFrame with keyboard input. For exact replay the presses must go to game.step one step at a time, so take control of the stepping: before the page's scripts run, add a script that controls requestAnimationFrame and performance.now, and wrap game.step so that each call uses the next saved input and extra calls do nothing. Set campaign.night before the night is created (the saved campaign is in localStorage; read main.ts for the key). The renderer has its own pedestrians and calls game.pedestrianHit, which headless runs never do, so make that a no-op.
- Check that the page's state matches the headless replay by comparing the state hash at several steps. If it differs, the clip is not made and the log says so. Never show a clip that does not show what was measured.
- Take one frame at a time on that controlled clock and join the frames with ffmpeg, so a slow computer still gives smooth film. Start about 3 seconds before the bug, end about 2 seconds after, and slow down the moment itself.
- Captions in plain words, large enough to read: "Before" and "After", the bug number, seed and night, and the measured fact, for example how long the person was inside the building. All numbers come from the run log.
- night/film.mp4 joins up to 10 clips, 1920x1080, H.264, with a short title card for each. `npm run film` can also remake it from the log and recordings.
- A film that fails never fails the bug's fix: log it and go on. Use at most 2 CPU threads for the browser and ffmpeg while the night runs.

Tests: the page-control script and the caption text as unit tests, and one full clip as a test that is skipped when Chromium is missing.

Keep functions small. Do not commit or push. End with `npm run check`, then make a real clip for the seed 4, night 1 recording with the same version on both sides if there is no fix yet, and report its path, length and whether the hashes matched.

Facts for this machine: start the browser with executablePath /usr/bin/chromium, because Playwright's own download is not installed and nothing may be installed. Use headless mode with software or GPU drawing, whichever gives a correct picture of the three.js scene. If your sandbox cannot start Chromium or open a local port, write everything, test what you can, and say exactly which command I should run.

This prompt runs in a separate copy of the repo while another session works on src/night, src/shrink, src/judge and src/log. Change only src/film, src/night/steps/film.ts, src/cli/film.ts, package.json (one script line), and the new tests, so the two can be joined.

A real fixed bug to film exists here: night/bugs/B001 (film-plan.json, shrunk.json), with the old version 1df3b88 and the new version a221545 on branch playtest/2026-12-22 in night/game. Make worktrees for the two versions under night/film-work, use night/game/node_modules for vite, and remove the worktrees afterwards. The first few minutes of that recording may be long: run the steps before the clip without drawing.
