Small polish of the report, from reading a real trial report. No network. Do not start a browser or use the graphics card: another job on this computer is being timed. Run tests with `node --test --test-skip-pattern="one full clip" "test/**/*.test.ts"` instead of npm test.

1. The process table lists finished film helper processes as "no stop line", as if they had crashed. Mark each process by what it was: "night" or "film of B003". Film processes: "finished", "failed" or "no end line" from their own film lines. Put the night's processes first.
2. A night process that was followed by a "lock taken-over" line naming its pid as dead: write "killed or crashed; taken over by <pid> after <seconds> s".
3. The bug table is too wide to read. In the table keep: bug, status, rule, seed and night, how often found, measured, commit, film. Move the Referee's reason, the Fixer runs and the Judge's result to one short section per bug that was worked on. In the Judge's result show only the numbers that matter: does it break the old version, findings on the new one, variations that broke old and new, game tests passed, fresh nights on each version. Full numbers stay in the log.
4. A summary of three or four sentences at the top, made from the log's numbers only.
5. With film.crew "off", the film column says "planned, not filmed yet", and `npm run film` later adds its lines to the same log, so the report then shows the clip.

Do not commit. End with the typecheck and the tests.
