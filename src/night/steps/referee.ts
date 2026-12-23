import type { Finding } from "../../rules/types.ts";
import type { Situation } from "../../bugs/situation.ts";

export type Verdict = "bug" | "intended" | "needs V";

export interface RefereeInput {
  bug: string;
  finding: Finding;
  situation: Situation;
  seed: number;
  night: number;
  style: string;
  /** A few lines of game code around the thing. */
  code: string;
  /** A short text map of the place at the finding's first step. */
  map: string;
}

export interface RefereeAnswer {
  verdict: Verdict;
  /** One reason, at most 200 characters (a longer one is cut at a word end). */
  reason: string;
}

/** The Referee could not be asked (the call failed): no verdict, the bug is tried again later. */
export class RefereeUnavailableError extends Error {
  readonly code: string = "referee_unavailable";
}

/**
 * The Referee answered, but off the schema twice: no verdict either. It is treated
 * like a failed call; `answers` keeps the start of each answer for the log.
 */
export class RefereeOffSchemaError extends RefereeUnavailableError {
  override readonly code: string = "referee_off_schema";
  readonly answers: string[];
  constructor(answers: string[]) {
    super("the Referee's answer did not match the schema twice");
    this.answers = answers;
  }
}

/**
 * Decides whether a finding is a bug: the Omega agent is in src/referee; the simple one stays for the kill test.
 * `decide` throws RefereeUnavailableError when the call itself failed.
 */
export interface Referee {
  decide(input: RefereeInput): Promise<RefereeAnswer>;
}

/** Every finding breaks a world rule, so until the real Referee exists each one is a bug. */
export const simpleReferee: Referee = {
  decide: async (input) => ({ verdict: "bug", reason: `simple referee: ${input.finding.rule} breaks a world rule` }),
};
