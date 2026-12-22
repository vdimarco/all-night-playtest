import { loadGame } from "../../game/loader.ts";
import type { Recording } from "../../record/recording.ts";
import type { Finding } from "../../rules/types.ts";
import { replay } from "../../run/night.ts";
import { DEFAULT_SHRINK_LIMITS, sameBug } from "../../shrink/shrink.ts";
import type { GameRepo } from "../gameRepo.ts";

/** Folders a fix may change. */
export const FIX_FOLDERS = ["src/sim", "src/city", "test"] as const;

export interface JudgeInput {
  bug: string;
  repo: GameRepo;
  /** The tip the worktree started from. */
  base: string;
  worktree: string;
  recording: Recording;
  finding: Finding;
}

export interface JudgeVerdict {
  accepted: boolean;
  /** Short, so it can go to the Fixer. */
  reason: string;
  /** What was measured, for the log. */
  checks: Record<string, string | number | boolean>;
}

/** Accepts or rejects a fix. Prompt 5 replaces the simple one with the full Judge. */
export interface Judge {
  judge(input: JudgeInput): Promise<JudgeVerdict>;
}

const allowed = (f: string): boolean => FIX_FOLDERS.some((d) => f === d || f.startsWith(`${d}/`));

/** Cheapest first: what changed, then the saved presses on the new version. */
export const simpleJudge: Judge = {
  judge: async (input) => {
    const changed = input.repo.changedFiles(input.worktree, input.base);
    const outside = changed.filter((f) => !allowed(f));
    const checks: JudgeVerdict["checks"] = { changedFiles: changed.length, outside: outside.length };
    if (!changed.length) return { accepted: false, reason: "nothing changed", checks };
    if (outside.length) return { accepted: false, reason: `changed files outside src/sim, src/city and test: ${outside.slice(0, 5).join(", ")}`, checks };
    const game = await loadGame(input.worktree);
    const still = replay(input.recording, game).findings.find((f) => sameBug(input.finding, f, DEFAULT_SHRINK_LIMITS.sameMetres));
    checks.stillBreaks = !!still;
    if (still) return { accepted: false, reason: `the saved presses still break ${still.rule} at ${still.time.toFixed(2)} s (${still.detail})`, checks };
    return { accepted: true, reason: "the saved presses no longer break the rule, and only allowed folders changed", checks };
  },
};
