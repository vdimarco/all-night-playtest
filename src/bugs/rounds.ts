/**
 * Rounds of a bug. A closed bug (fixed and committed, or already fixed) whose key
 * is found again on a version that holds the closing commit is opened again as a
 * new round. Round 1 keeps the plain names (B001, the bug key); a later round adds
 * a suffix where a new name is needed: B001r2 for folders, branches, workflow runs
 * and log lines, `<key>#r2` for the queue job, "Bug: B001 (round 2)" in the commit.
 */

/** Most rounds a bug gets: the first and one reopening. */
export const MAX_ROUNDS = 2;

/** Outcomes that close a bug with a commit, and so can be reopened. */
export const REOPENS = new Set(["committed", "already-fixed"]);

const ID_RE = /^(B\d{3,6})(?:r(\d{1,2}))?$/;
const JOB_RE = /^(.*)#r(\d{1,2})$/;

/** The name of a bug's round: B001 for round 1, B001r2 for round 2. */
export const roundId = (bug: string, round: number): string => (round <= 1 ? bug : `${bug}r${round}`);

/** B001r2 gives B001 and 2; B001 gives B001 and 1. */
export function splitId(id: string): { bug: string; round: number } {
  const m = ID_RE.exec(id);
  if (!m) return { bug: id, round: 1 };
  return { bug: m[1]!, round: m[2] ? Number(m[2]) : 1 };
}

/** For people: "B001" or "B001 (round 2)". */
export function bugLabel(id: string): string {
  const { bug, round } = splitId(id);
  return round > 1 ? `${bug} (round ${round})` : bug;
}

/** The queue job's key for a round of a bug key. */
export const jobKey = (key: string, round: number): string => (round <= 1 ? key : `${key}#r${round}`);

/** The bug key and round of a queue job's key. */
export function splitJobKey(job: string): { key: string; round: number } {
  const m = JOB_RE.exec(job);
  return m ? { key: m[1]!, round: Number(m[2]) } : { key: job, round: 1 };
}

/** Two commit names for the same commit: one may be short. */
export function sameCommit(a: string, b: string): boolean {
  if (a.length < 7 || b.length < 7) return false;
  return a.startsWith(b) || b.startsWith(a);
}
