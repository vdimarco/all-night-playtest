Prompt 6 of 10 from SPEC.md: the report. `npm run report` builds night/REPORT.md from night/run-log.jsonl and nothing else: no git, no queue file, no clock. The same log always gives the same report, byte for byte.

Contents, in plain words, short:
- Start, end and length of the run in UTC. Longest gap between heartbeats. Every process id with its start time, so a crash and restart are visible.
- Nights played, per style. Findings per rule.
- One row per bug: number, rule, seed and night, what was measured (for example how long the person was inside the building), Referee's answer and reason, Fixer attempts with Tirion session ids, Judge's result with its numbers, commit, film clip.
- Fixer runs used of the cap, and whether the cap or a usage limit was reached.
- What was rejected and why. What was not checked, for example SonarQube on the game's code.
If the log lacks something an earlier step should have written, fix the step that writes the log, not the report. Bugs that the Judge rejected and bugs that nobody fixed are shown as clearly as the fixed ones. A number that is not in the log is never shown.

Also fix the time shown for a run that is still going: say "still running at <last log time>".

Tests: a small sample log in the test folder, a log with a crash in the middle, an empty log, and a log with a cut-off last line.

Keep functions small. Do not commit or push. End with `npm run check` and report the real output.
