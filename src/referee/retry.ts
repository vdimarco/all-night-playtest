import type { LogEntry } from "../log/runLog.ts";

/** Wait after an agent call (Referee or Coach) failed, before the next try, s. */
export const AGENT_RETRY_SECONDS = 60;
/** Wait between tries once `AGENT_FAILS_BEFORE_SLOW` calls in a row have failed, s. */
export const AGENT_SLOW_RETRY_SECONDS = 600;
export const AGENT_FAILS_BEFORE_SLOW = 3;

/** The log result of a failed agent call. */
export const UNAVAILABLE = "unavailable";

/**
 * Failed calls in a row at the end of the log for one agent's step ("referee" or
 * "coach"), whatever the bug: "unavailable" lines back to the last other line of
 * that step. Lines in `skip` (the Coach's "start") neither count nor break the run.
 */
export function failsInARow(entries: readonly LogEntry[], step: string, skip: readonly string[] = []): number {
  let n = 0;
  for (let k = entries.length - 1; k >= 0; k--) {
    const e = entries[k]!;
    if (e.step !== step || skip.includes(e.result)) continue;
    if (e.result !== UNAVAILABLE) break;
    n++;
  }
  return n;
}

/** How long to wait after `inARow` failed calls, and the log's note when the wait is the long one. */
export function retryAfter(inARow: number): { waitSeconds: number; note?: string } {
  if (inARow < AGENT_FAILS_BEFORE_SLOW) return { waitSeconds: AGENT_RETRY_SECONDS };
  return { waitSeconds: AGENT_SLOW_RETRY_SECONDS, note: `${inARow} failed calls in a row: waiting ${AGENT_SLOW_RETRY_SECONDS / 60} minutes between tries` };
}
