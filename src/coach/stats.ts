import type { LogEntry } from "../log/runLog.ts";
import { nightsByStyle } from "../night/styleNights.ts";
import type { NightInfo } from "../night/tally.ts";
import { RULE_NAMES } from "../rules/types.ts";
import { UNAVAILABLE } from "../referee/retry.ts";

/** The Coach's lines in the run log. */
export const COACH = "coach";

export interface StyleRecord {
  name: string;
  nights: number;
  /** Findings per rule, every rule listed. */
  findings: Record<string, number>;
}

const noFindings = (): Record<string, number> => Object.fromEntries(RULE_NAMES.map((r) => [r, 0]));

/** The rule of a "find" line: its bug key starts with the rule. */
const ruleOf = (e: LogEntry): string | undefined => (typeof e.data?.key === "string" ? e.data.key.split(":")[0] : undefined);

function addFinding(out: Map<string, StyleRecord>, e: LogEntry): void {
  const style = e.data?.style;
  const rule = ruleOf(e);
  if (typeof style !== "string" || !rule) return;
  const r = out.get(style) ?? { name: style, nights: 0, findings: noFindings() };
  r.findings[rule] = (r.findings[rule] ?? 0) + 1;
  out.set(style, r);
}

/** Every style played so far, with its nights and its findings per rule, from the log. */
export function styleRecords(entries: readonly LogEntry[], styles: readonly string[], builtIns: readonly string[]): StyleRecord[] {
  const nights = nightsByStyle(entries, builtIns);
  const out = new Map<string, StyleRecord>(styles.map((name) => [name, { name, nights: nights.get(name) ?? 0, findings: noFindings() }]));
  for (const e of entries) if (e.step === "find") addFinding(out, e);
  return [...out.values()];
}

/** Rules no style has broken yet. */
export const silentRules = (records: readonly StyleRecord[]): string[] =>
  RULE_NAMES.filter((rule) => records.every((r) => !r.findings[rule]));

const playedNights = (e: LogEntry): number => {
  const d = e.data;
  if (typeof d?.next === "number" && typeof d.from === "number") return d.next - d.from;
  return 0;
};

/** Nights played since the last new bug or the last Coach run, whichever came later. A Coach call that failed is no run. */
export function nightsWithoutNews(entries: readonly LogEntry[]): number {
  let nights = 0;
  let failed = 0;
  for (let k = entries.length - 1; k >= 0; k--) {
    const e = entries[k]!;
    if (e.step === COACH && e.result === UNAVAILABLE) failed++;
    if (e.step === COACH && e.result === "start" && failed > 0) {
      failed--;
      continue;
    }
    if ((e.step === "find" && e.result === "new") || (e.step === COACH && e.result === "start")) break;
    if (e.step === "play" && (e.result === "batch" || e.result === "error")) nights += playedNights(e);
  }
  return nights;
}

/** Coach runs tonight: starts, less the calls that failed (those do not count toward perNight). */
export function coachRunsTonight(entries: readonly LogEntry[], night: NightInfo): number {
  const coach = entries.slice(night.startIndex).filter((e) => e.step === COACH);
  return coach.filter((e) => e.result === "start").length - coach.filter((e) => e.result === UNAVAILABLE).length;
}
