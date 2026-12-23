Small urgent fix from the trial run. No network.

1. Measured with 5 real calls: the Referee's reasons were 195, 200, 219, 202 and 242 characters, so 3 of 5 good answers were thrown away for being over 200, and bugs were closed as "needs V". Models cannot count characters. Ask for "one short sentence, at most 25 words". Accept any reason up to 1,000 characters and cut it to 200 at a word end with "…". The verdict must still be exactly one of the three, with no other fields. Do the same for the Coach's reason (not its settings). When an answer is still not accepted, log the first 300 characters of it, as data.
2. An answer that misses the schema twice is not a verdict either. Treat it like a failed call (put back, wait, try again), at most 3 times per bug, and only then "needs V" with that reason.
3. Verdicts in the instructions: the world rules are the owner's list of things that must never happen. "bug": the rule was really broken in the game, whatever the cause. "intended": the game's code shows on purpose that this may happen. "needs V": only when the data does not show whether the rule was broken at all. Not knowing the exact cause is not a reason for "needs V"; the Fixer finds the cause.

Tests for each point. Do not commit. End with `npm run check`.
