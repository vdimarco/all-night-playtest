Urgent follow-up to prompt 5, found in a test night. The shell has no network. Small change, no refactoring.

1. Every real Referee call failed. src/referee/claudeProvider.ts runs `claude -p` with the owner's HOME, so it loads the owner's personal instructions, hooks, plugins and MCP servers: about 1.2 million tokens, "Prompt is too long". Start it clean. This was tested by hand and works in under a second with 590 tokens:
   claude -p --safe-mode --strict-mcp-config --no-session-persistence --system-prompt <system text> --output-format json --tools "" --model <model>, user text on stdin.
   Put the request's system messages in --system-prompt and the rest on stdin. Show claude's own error text in thrown errors; Omega turned it into a misleading "too large: 815 estimated tokens".
2. A Referee that could not answer is not a verdict. The night logged "needs V" and closed B001, B003 and B007 for good, so nothing was ever fixed. When the call itself fails (not when the answer is "needs V"), log "referee unavailable" with the error, put the bug back without using up its attempts, and try again after 60 s. After three failed calls in a row for any bugs, wait 10 minutes between tries and say so in the log. Only a real answer closes a bug. The report counts these failures under "Not checked".
3. The same goes for the Coach: a failed call is logged and tried again later, and does not count toward coach.perNight.
4. src/night/players.ts logs nights per style twice, as perStyle and as styles, after a merge. Keep perStyle only and make the Coach and the report read that; old log lines with only `styles` need not work.

Tests with fakes for each point. Add `npm run agents-check`: one tiny real call to the Referee's model that prints ok or the error, so it can be run before a night. It is not part of npm test. You cannot run it in your sandbox; I will.

Do not commit or push. End with `npm run check`.
