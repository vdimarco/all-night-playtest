/**
 * SPEC.md's Judge rule 5: SonarQube reports no new issue in the changed code.
 * The answer is either a real scan with its count, or "not checked". A "not
 * checked" is never a pass: the Judge's checks and the report say so plainly.
 */
export type SonarAnswer =
  | { status: "checked"; pass: boolean; newIssues: number }
  | { status: "not-checked"; why: string };

export interface SonarInput {
  worktree: string;
  base: string;
  files: readonly string[];
}

export interface SonarCheck {
  scan(input: SonarInput): Promise<SonarAnswer>;
}

/** The game repo is not a SonarQube project and the night has no network, so nothing scans it tonight. */
export const sonarNotAvailable: SonarCheck = {
  scan: async () => ({ status: "not-checked", why: "the game repo is not a SonarQube project and the night has no network" }),
};

/** The word for the log and the report: "pass", "fail" or "not checked", never a pass by default. */
export function sonarWord(a: SonarAnswer): "pass" | "fail" | "not checked" {
  if (a.status === "not-checked") return "not checked";
  return a.pass && a.newIssues === 0 ? "pass" : "fail";
}
