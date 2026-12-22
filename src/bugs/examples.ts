import type { LogEntry } from "../log/runLog.ts";
import type { Finding } from "../rules/types.ts";

/** One time a bug was found: written as the data of a "find" log line. */
export interface Example {
  key: string;
  recording: string;
  seed: number;
  night: number;
  style: string;
  /** Steps in the recording. */
  steps: number;
  /** How clearly it shows the bug: see strength(). */
  strength: number;
  time: number;
  x: number;
  z: number;
}

/** Metres past the allowed move for a jump, seconds for every other rule. Bigger is clearer. */
export function strength(f: Finding): number {
  if (f.rule !== "jump") return f.seconds;
  const m = /moved ([\d.]+) m .* allows ([\d.]+) m/.exec(f.detail);
  return m ? Math.round((Number(m[1]) - Number(m[2])) * 100) / 100 : 0;
}

/**
 * The earliest finding first: a replay costs as many steps as come before the
 * finding, so an early one shrinks fast. Then the clearest, then the shortest recording.
 */
export function better(a: Example, b: Example): boolean {
  if (a.time !== b.time) return a.time < b.time;
  if (a.strength !== b.strength) return a.strength > b.strength;
  return a.steps < b.steps;
}

const asExample = (e: LogEntry): Example | null => (e.step === "find" && e.bug && e.data ? (e.data as unknown as Example) : null);

export interface BugTally {
  /** Times found, the first time included. */
  count: number;
  best: Example;
}

/** Count and best example of each bug, read from the run log's "find" lines. */
export function tallyBugs(entries: readonly LogEntry[]): Map<string, BugTally> {
  const out = new Map<string, BugTally>();
  for (const e of entries) {
    const ex = asExample(e);
    if (!ex || !e.bug) continue;
    const cur = out.get(e.bug);
    if (!cur) out.set(e.bug, { count: 1, best: ex });
    else out.set(e.bug, { count: cur.count + 1, best: better(ex, cur.best) ? ex : cur.best });
  }
  return out;
}
