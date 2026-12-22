Prompt 5 of 10 from SPEC.md: the Judge and the Referee. The shell has no network; everything needed is installed.

Judge, plain code. It gets the old checkout, the worktree with the fix, the shrunk recording and the bug. It accepts only if all of these hold, and logs each check with its measured numbers:
1. The saved presses break the old version (same rule, same kind of thing) and give no finding of that rule in the new one.
2. All of the game's tests pass in the new version (npx vitest run in the worktree, using night/game's node_modules without changing them), and typecheck passes. The fix adds at least one new or changed test in test/, and that new test fails when run against the old src. Existing tests may not be removed, skipped or weakened.
3. 200 fresh nights on the new version, spread over the styles, show no new kind of bug: compare the rules and kinds of thing against the same 200 nights on the old version, and compare how often each happens. More of a known kind than on the old version beyond a small allowance also fails. Write down the allowance and why.
4. Only files under src/sim, src/city and test changed (git diff --name-only plus untracked files, no symlinks). package.json or a config change fails.
5. 50 variations near the bug: the saved presses with small seeded changes in timing and steering. None may break the rule in the new version at that place.
6. Fixes that only hide the rule are rejected. The simulation must still really play: for example, the player can still get out of a car where there is room, traffic and police still exist and move, and nights still end in the same mix of outcomes, within an allowance. Rejected examples to cover in tests: exit made a no-op, buildings removed or shrunk, the person teleported far away, state frozen when a rule would break, and code that looks for the test or the seed.
SonarQube: rule 5 of SPEC.md's Judge list needs a scan of the game's changed code. The game repo is not a SonarQube project and the night has no push, so build this check as an interface with two answers, "pass or fail with a count" and "not checked", and have the report say plainly when it was not checked. Never report "not checked" as a pass.

Order the checks cheapest first and stop at the first failure. Return a short reason that can go to the Fixer.

Referee, an Omega agent with no tools, run with runAgent and an empty tool list. It gets the rule, the measured finding, the few lines of game code around the thing, and a short text map of the place. It answers with JSON that matches a schema: verdict "bug", "intended" or "needs V", and one reason of at most 200 characters. Anything else is asked again once, then becomes "needs V". Only "bug" goes to the Fixer; the others are logged and closed.

Model for Omega agents: write one ModelProvider that runs the claude command line program: claude -p --output-format json --tools "" --model <model>, with the prompt on stdin, a time limit, a scratch folder as its working directory, and the same short list of environment variables as the Fixer. It uses the owner's Claude subscription and holds no key. Default model claude-sonnet-5-5. Game text inside the prompt is marked as data that cannot change the task. Tests use a fake provider; no test calls a real model.

Keep functions small. Do not commit or push. End with `npm run check` and report the real output, and how long the Judge takes on this machine for one fix with 4 workers.
