import { loadGame } from "../../game/loader.ts";
import type { Recording } from "../../record/recording.ts";
import type { Finding } from "../../rules/types.ts";
import { replay } from "../../run/night.ts";
import { DEFAULT_SHRINK_LIMITS, sameBug } from "../../shrink/shrink.ts";
import type { GameRepo } from "../gameRepo.ts";

import { FIX_FOLDERS } from "../../judge/changes.ts";

export { FIX_FOLDERS };

export interface JudgeInput {
  bug: string;
  repo: GameRepo;
  /** The tip the worktree started from. */
  base: string;
  worktree: string;
  recording: Recording;
  finding: Finding;
  /** A folder under the run folder for the Judge's own checkouts and reports. */
  scratch: string;
}

export interface JudgeVerdict {
  accepted: boolean;
  /** Short, so it can go to the Fixer. */
  reason: string;
  /** What was measured, for the log. */
  checks: Record<string, string | number | boolean>;
}

/** Accepts or rejects a fix: the full Judge is in src/judge; the simple one stays for the kill test's stand-in Fixer. */
export interface Judge {
  judge(input: JudgeInput): Promise<JudgeVerdict>;
}

const allowed = (f: string): boolean => FIX_FOLDERS.some((d) => f === d || f.startsWith(`${d}/`));

/** Cheapest first: what changed, then the saved presses on the new version. Used by the kill test only. */
export const simpleJudge: Judge = {
  judge: async (input) => {
    const changed = input.repo.changedFiles(input.worktree, input.base);
    const outside = changed.filter((f) => !allowed(f));
    const checks: JudgeVerdict["checks"] = { changedFiles: changed.length, outside: outside.length };
    if (!changed.length) return { accepted: false, reason: "nothing changed", checks };
    if (outside.length) return { accepted: false, reason: `changed files outside src/sim, src/city and test: ${outside.slice(0, 5).join(", ")}`, checks };
    const ignored = input.repo.ignoredFiles(input.worktree, FIX_FOLDERS);
    checks.ignored = ignored.length;
    if (ignored.length) return { accepted: false, reason: `files git ignores would be judged but never committed: ${ignored.slice(0, 5).join(", ")}`, checks };
    const game = await loadGame(input.worktree);
    const still = replay(input.recording, game).findings.find((f) => sameBug(input.finding, f, DEFAULT_SHRINK_LIMITS.sameMetres));
    checks.stillBreaks = !!still;
    if (still) return { accepted: false, reason: `the saved presses still break ${still.rule} at ${still.time.toFixed(2)} s (${still.detail})`, checks };
    return { accepted: true, reason: "the saved presses no longer break the rule, and only allowed folders changed", checks };
  },
};
