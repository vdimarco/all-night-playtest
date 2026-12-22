import type { LogEntry } from "../log/runLog.ts";

/** Log steps and results the night writes, in one place so the counts read the same words. */
export const LOG = {
  night: "night",
  fix: "fix",
  judge: "judge",
} as const;

export interface NightInfo {
  /** Index of the night's "start" line in the log. */
  startIndex: number;
  date: string;
  endsAt: string;
}

/** The night that is still going: the last "night start" with no "end" after it, before its end time. */
export function openNight(entries: readonly LogEntry[], now: Date): NightInfo | null {
  for (let k = entries.length - 1; k >= 0; k--) {
    const e = entries[k]!;
    if (e.step !== LOG.night) continue;
    if (e.result === "end") return null;
    if (e.result !== "start") continue;
    const date = e.data?.date;
    const endsAt = e.data?.endsAt;
    if (typeof date !== "string" || typeof endsAt !== "string") return null;
    return Date.parse(endsAt) > now.getTime() ? { startIndex: k, date, endsAt } : null;
  }
  return null;
}

const tonight = (entries: readonly LogEntry[], night: NightInfo): readonly LogEntry[] => entries.slice(night.startIndex);

function unavailableRuns(entries: readonly LogEntry[]): Set<unknown> {
  return new Set(entries.filter((e) => e.step === LOG.fix && e.result === "unavailable").map((e) => e.data?.run));
}

/**
 * Fixer runs started tonight. A run that was killed has a start and no end, so
 * it counts; a run that ended with exit 75 (the provider was not there) does not.
 */
export function fixerRunsTonight(entries: readonly LogEntry[], night: NightInfo): number {
  const these = tonight(entries, night);
  const skip = unavailableRuns(these);
  return these.filter((e) => e.step === LOG.fix && e.result === "start" && !skip.has(e.data?.run)).length;
}

/** Fixer starts tonight that counted, by rule. */
export function fixerRunsByRule(entries: readonly LogEntry[], night: NightInfo): Map<string, number> {
  const these = tonight(entries, night);
  const skip = unavailableRuns(these);
  const out = new Map<string, number>();
  for (const e of these) {
    if (e.step !== LOG.fix || e.result !== "start" || skip.has(e.data?.run)) continue;
    const rule = String(e.data?.rule);
    out.set(rule, (out.get(rule) ?? 0) + 1);
  }
  return out;
}

/** Attempts a bug has used: fixes the Judge has ruled on. A killed or unavailable run is not an attempt. */
export function judgedAttempts(entries: readonly LogEntry[], bug: string): number {
  return entries.filter((e) => e.step === LOG.judge && e.bug === bug && (e.result === "accepted" || e.result === "rejected")).length;
}

/** Fixer starts for a bug ever, so each run gets its own id. */
export function fixerStartsFor(entries: readonly LogEntry[], bug: string): number {
  return entries.filter((e) => e.step === LOG.fix && e.result === "start" && e.bug === bug).length;
}

/** The Judge's last reason for rejecting this bug's fix. */
export function lastRejection(entries: readonly LogEntry[], bug: string): string | null {
  for (let k = entries.length - 1; k >= 0; k--) {
    const e = entries[k]!;
    if (e.step === LOG.judge && e.bug === bug && e.result === "rejected") return typeof e.data?.reason === "string" ? e.data.reason : null;
  }
  return null;
}
