Prompt 10 of 10 from SPEC.md: the README. Short, plain words, for a contest judge who has five minutes.

- What it does, in three sentences, and one real example taken from night/REPORT.md if a finished run exists there. Any number must come from that report. If there is no finished run yet, leave a clear marked gap instead of a number.
- How to run it: requirements, fetch the game, play one night, replay a recording, start a night, make the report and film.
- How Tirion and Omega work together: a small text diagram of Players, queue, shrink, Referee, Fixer (Tirion through SubagentSupervisor in a LocalSandbox), Judge, commit, film. Name the Omega features really used, checked against the code.
- What happens after a crash, and the kill test with its command.
- What the Judge checks, and what it does not check. SonarQube scans this repo; it does not scan the game's fixes during the night.
- Safety: what the Fixer can and cannot reach, the cap of 25 runs of 15 minutes, no push, no merge, no deploy.
- Known limits, honestly.
- AI tools used: Tirion wrote the code (with Claude Opus 5.5 as its model). Claude wrote the plan (SPEC.md) and the prompts in prompts/, installed the npm packages, checked each step and made the commits. The Referee and Coach are Omega agents on Claude Sonnet 5.5. List here any code not written by Tirion; read `git log` and prompts/ to check.

Link SPEC.md, the prompts folder, the license and the SonarQube Cloud project (https://sonarcloud.io/project/overview?id=vdimarco_all-night-playtest).

Do not commit or push. End with `npm run check` and check that every command in the README really exists in package.json.

Notes: the night runs from a second clean clone, so that work on the main copy cannot disturb it. ops/all-night-playtest.service (the systemd user service) and one line in test/film.test.ts were written by Claude; so were SPEC.md, prompts/, and the settings of the .gitignore line for /night/. There is no finished run yet: leave one marked gap, "RESULTS GO HERE", for the example and the numbers. Explain in one paragraph why the game runs on its own maths functions (Node and Chromium give different last digits for sin, cos, atan2 and exp, so a filmed replay drifted from the measured one). List the prompts folder as the record of how Tirion was used, including the follow-ups that real test runs made necessary.
