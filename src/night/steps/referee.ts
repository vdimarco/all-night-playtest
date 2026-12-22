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
}

export interface RefereeAnswer {
  verdict: Verdict;
  /** One reason, at most 200 characters. */
  reason: string;
}

/** Decides whether a finding is a bug. Prompt 5 replaces the simple one with an Omega agent. */
export interface Referee {
  decide(input: RefereeInput): Promise<RefereeAnswer>;
}

/** Every finding breaks a world rule, so until the real Referee exists each one is a bug. */
export const simpleReferee: Referee = {
  decide: async (input) => ({ verdict: "bug", reason: `simple referee: ${input.finding.rule} breaks a world rule` }),
};
