import type { LogEntry } from "../log/runLog.ts";
import type { Contains } from "./queue.ts";

/** Steps and results of the lines this file reads and writes. */
export const AFTER = { step: "already-fixed", closed: "closed", notSeen: "not-seen" } as const;

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** A fix on the night's branch, from the "commit" lines. */
export interface FixCommit {
  bug: string;
  commit: string;
}

export function fixCommits(entries: readonly LogEntry[]): FixCommit[] {
  const out: FixCommit[] = [];
  for (const e of entries) {
    const commit = str(e.data?.commit);
    if (e.step === "commit" && (e.result === "done" || e.result === "already") && e.bug && commit && !out.some((f) => f.bug === e.bug)) out.push({ bug: e.bug, commit });
  }
  return out;
}

/** The fixes (bug numbers) a version holds, for the "play" line: what the report splits nights by. */
export function holdsOf(entries: readonly LogEntry[], version: string, contains: Contains): string[] {
  return fixCommits(entries).filter((f) => contains(version, f.commit)).map((f) => f.bug);
}

/** A bug closed as already fixed, and its round not reopened since. */
interface Closing {
  bug: string;
  key: string;
  commit: string;
  at: number;
}

function closings(entries: readonly LogEntry[]): Closing[] {
  const reopened = new Set(entries.filter((e) => e.step === "bug" && e.result === "reopened").map((e) => str(e.data?.of)));
  const out: Closing[] = [];
  entries.forEach((e, at) => {
    const key = str(e.data?.key);
    const commit = str(e.data?.commit);
    if (e.step === AFTER.step && e.result === AFTER.closed && e.bug && key && commit && !reopened.has(e.bug)) out.push({ bug: e.bug, key, commit, at });
  });
  return out;
}

export interface SinceClose {
  /** The commit that closed it. */
  commit: string;
  /** Nights played after the close on versions that hold that commit. */
  nights: number;
  /** Times its key was found after the close on such a version (only when no round was left to reopen). */
  foundAgain: number;
}

/**
 * For each bug closed as already fixed and not reopened: the nights played since on
 * versions that hold its closing commit, and how often its key was found there.
 * Read from the "play" lines' version and nights and the "find" lines' version.
 */
export function sinceClose(entries: readonly LogEntry[], contains: Contains): Record<string, SinceClose> {
  const out: Record<string, SinceClose> = {};
  for (const c of closings(entries)) {
    const s: SinceClose = { commit: c.commit, nights: 0, foundAgain: 0 };
    for (const e of entries.slice(c.at + 1)) {
      const version = str(e.data?.version);
      if (!version || !contains(version, c.commit)) continue;
      if (e.step === "play" && e.result === "batch") s.nights += num(e.data?.nights);
      if (e.step === "find" && e.data?.key === c.key) s.foundAgain++;
    }
    out[c.bug] = s;
  }
  return out;
}
