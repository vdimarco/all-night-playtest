Join the film with the rest. A git merge of the film branch into main is in progress with conflict markers in package.json and src/record/recording.ts. No network. Edit files only; do not run git add, commit, merge or push.

1. Resolve both conflicts, keeping both sides. package.json keeps the scripts report, kill-test, agents-check and film. parseRecording keeps main's way (build a new object from checked fields, for SonarQube's data-flow rules) and adds the film side's checks of format 1, format and maths version; `maths` must be in the returned object as the constant, not the parsed value.
2. Apply main's SonarQube patterns to the new film files: programs by absolute path from the fixed list, paths through projectPath, sorting with byCodeUnit, no parsed or argument strings printed or logged unchecked, no regular expressions that backtrack, small functions.
3. src/night/runNight.ts still uses simpleFilmCrew. Use browserFilmCrew in a real night (setting film.crew: "browser" or "off", default browser), beside the bug loop. At the end of the night wait for running films up to their limit, then join night/film.mp4 from up to 10 clips, then write the "night stop" line. After a restart, films that were asked for but not made are made. The kill test and other tests must not start a browser unless they are the film's own.
4. When a fix's own shrunk recording is the source, the bug may show only briefly. If the log has a clearer example of the same key on the old version (longer finding, not later than 60 s into the night), film that one instead, provided the same presses give no finding of that rule on the new version. Say in the log which was filmed.
5. Title card: "Bug B001" and what went wrong in plain words. In a clip of a bug, show what the Fixer changed in one short line on the title card, from the log.
6. The caption "No finding: the world rules saw nothing wrong" becomes "Same presses, no bug".

End with `npm run check` and report.
