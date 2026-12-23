Follow-up from a second test night. The shell has no network. Small change.

The night works: two fixes were made and accepted, and later findings on the newest version dropped to zero. One gap: a bug that is closed ("already fixed", or fixed and committed) stays "done" in the queue, and Omega's queue treats a done job as live, so finding the same key again on a newer version only adds to its count. It is never worked on again. "Already fixed" is also only a guess, because a fix changes how a night plays out.

1. When a closed bug's key is found again in a recording made on a game version that already contains the commit that closed it (or, for "needs V" and "rejected", do not reopen), reopen it: a new job for the same key with the new recording, and a log line "reopened" with the count, the version and the closing commit. Keep the bug's number and add a suffix or a round number where the code needs a new name (branch, folder, commit search), so that commit-once still holds per round and the commit message says "Bug: B001 (round 2)". Limit: 2 rounds per bug. The attempts per bug count per round.
2. After "already fixed", log how many nights have since been played on the newer version without that key, in the closing or a later line, so the report can say "closed as already fixed; not seen again in N nights". The report must not claim more than that.
3. For each accepted fix, the report shows findings of that situation per 1,000 nights before and after the fix, from the log. Log what is needed (nights per version).
4. Set in night.settings.json: players.nights 1 to 10, coach.afterNights 4000, coach.perNight 12. Bug keys must not depend on the night number.

Tests with the fake game or stand-ins for each point, and the kill test must still pass. Do not commit or push. End with `npm run check`.
