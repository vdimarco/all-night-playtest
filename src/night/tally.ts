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

/** A line that ends the night for good: its time was over or nothing was left. A stop by signal leaves it open. */
export const closesNight = (e: LogEntry): boolean => e.result === "end" || (e.result === "stop" && e.data?.reason !== undefined && e.data.reason !== "signal");

/** The night that is still going: the last "night start" with no closing stop after it, before its end time. */
export function openNight(entries: readonly LogEntry[], now: Date): NightInfo | null {
  for (let k = entries.length - 1; k >= 0; k--) {
    const e = entries[k]!;
    if (e.step !== LOG.night) continue;
    if (closesNight(e)) return null;
    if (e.result !== "start") continue;
    const date = e.data?.date;
    const endsAt = e.data?.endsAt;
    if (typeof date !== "string" || typeof endsAt !== "string") return null;
    return Date.parse(endsAt) > now.getTime() ? { startIndex: k, date, endsAt } : null;
  }
  return null;
}

const tonight = (entries: readonly LogEntry[], night: NightInfo): readonly LogEntry[] => entries.slice(night.startIndex);

/**
 * Fixer runs started tonight, every one: a killed run has a start and no end, and
 * a run that lost its provider used the plan too, so both count toward the cap.
 * (Neither counts as one of the bug's attempts: see judgedAttempts.)
 */
export function fixerRunsTonight(entries: readonly LogEntry[], night: NightInfo): number {
  return tonight(entries, night).filter((e) => e.step === LOG.fix && e.result === "start").length;
}

/** Fixer starts tonight, by rule. */
export function fixerRunsByRule(entries: readonly LogEntry[], night: NightInfo): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of tonight(entries, night)) {
    if (e.step !== LOG.fix || e.result !== "start") continue;
    const rule = String(e.data?.rule);
    out.set(rule, (out.get(rule) ?? 0) + 1);
  }
  return out;
}

/** Attempts a bug has used: fixes the Judge has ruled on. A killed or unavailable run is not an attempt. */
export function judgedAttempts(entries: readonly LogEntry[], bug: string): number {
  return entries.filter((e) => e.step === LOG.judge && e.bug === bug && (e.result === "accepted" || e.result === "rejected")).length;
}

/**
 * The Judge's verdict on the bug's last Fixer run, when the log already has it. A kill
 * after that line and before the step's checkpoint reruns the step; judging again
 * would count one attempt twice.
 */
export function verdictOfLastRun(entries: readonly LogEntry[], bug: string): { accepted: boolean; reason: string } | null {
  for (let k = entries.length - 1; k >= 0; k--) {
    const e = entries[k]!;
    if (e.bug !== bug) continue;
    if (e.step === LOG.fix && e.result === "start") return null;
    if (e.step === LOG.judge && (e.result === "accepted" || e.result === "rejected")) {
      return { accepted: e.result === "accepted", reason: typeof e.data?.reason === "string" ? e.data.reason : "" };
    }
  }
  return null;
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
