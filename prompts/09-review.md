Prompt 9 of 10 from SPEC.md: review and SonarQube. The shell has no network.

1. Review the whole repo as a careful reviewer would: correctness first, above all in crash recovery (kill -9 at any step), commit-once, the Fixer cap, and the Judge's checks. Look for ways a wrong result could reach the log or the report. Fix what is wrong and add a test for each fix.
2. Fix every issue in prompts/sonar-issues.txt, which is the current list from SonarQube Cloud for main. Fix causes. Do not suppress rules, exclude files, or change any quality gate or profile.
3. Do not add features.

Do not commit or push. End with `npm run check` and report the real output, the problems found in step 1 with file names, and any SonarQube issue that is left and why.

The film (src/film, src/cli/film.ts, src/night/steps/film.ts, test/film.test.ts) is being built in another copy of the repo: do not add or change those files. A test night is running from yet another copy; do not touch processes. For the tssecurity path and log findings, look at the whole flow from process.argv or a file to the sink: a checked, freshly built value (a strict pattern, or a name looked up in a list read from the folder) breaks the flow better than checking and passing the same string on. The stand-in Fixer in test/fixtures counts too.
