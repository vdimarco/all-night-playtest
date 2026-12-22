Prompt 7 of 10 from SPEC.md: the Coach, an Omega agent run with runAgent and no tools, on the same ModelProvider as the Referee.

It writes the next playing style as settings, never code. Input: the settings schema with ranges, the styles played so far with nights and findings per rule for each, and which rules have found nothing. Output: JSON with a name, a one-sentence reason and the settings. Check it against the schema strictly: unknown fields, missing fields, wrong types and out-of-range numbers are all rejected, not repaired. Ask again once with the errors, then keep the current styles. A rejected answer is logged.

When it runs: after a set number of nights with no new bug, and at most a set number of times a night (both in the settings file). When no bugs are left it is told to write harder styles. New styles are saved in night/ so that a restart keeps them, and are played along with the four built-in ones. Seeds never repeat within a style.

A failing or slow Coach must never stop the Players.

Tests with a fake provider: good settings, each kind of bad settings, code in place of settings, and a restart that keeps the new style.

Keep functions small. Do not commit or push. End with `npm run check` and report the real output.

This prompt runs in a separate copy of the repo while other sessions work on the report (src/report, and the lines that steps write to the log) and the film (src/film). Keep changes to shared files small so the three can be joined. Run agent calls the way the Referee does, off the main thread's critical path, with errors caught and logged.
