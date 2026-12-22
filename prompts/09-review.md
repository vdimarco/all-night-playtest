Prompt 9 of 10 from SPEC.md: review and SonarQube. The shell has no network.

1. Review the whole repo as a careful reviewer would: correctness first, above all in crash recovery (kill -9 at any step), commit-once, the Fixer cap, and the Judge's checks. Look for ways a wrong result could reach the log or the report. Fix what is wrong and add a test for each fix.
2. Fix every issue in prompts/sonar-issues.txt, which is the current list from SonarQube Cloud for main. Fix causes. Do not suppress rules, exclude files, or change any quality gate or profile.
3. Do not add features.

Do not commit or push. End with `npm run check` and report the real output, the problems found in step 1 with file names, and any SonarQube issue that is left and why.
