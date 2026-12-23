import { AFTER, fixCommits } from "../bugs/after.ts";
import { bugLabel } from "../bugs/rounds.ts";
import type { LogEntry } from "../log/runLog.ts";
import { field, num, str } from "./read.ts";

const nightWord = (n: number): string => `${n} night${n === 1 ? "" : "s"}`;

/** The bug key of a bug or round, from its "find" lines. */
const keyOf = (entries: readonly LogEntry[], bug: string): string | null =>
  str(field(entries.find((e) => e.step === "find" && e.bug === bug && str(field(e, "key"))), "key"));

/** The last "not seen" count the log has for a bug closed as already fixed. */
function notSeenOf(entries: readonly LogEntry[], bug: string): { nights: number; foundAgain: number } | null {
  const line = entries.findLast((e) => e.step === AFTER.step && e.result === AFTER.notSeen && typeof (field(e, "bugs") as Record<string, unknown> | undefined)?.[bug] === "object");
  if (!line) return null;
  const v = (field(line, "bugs") as Record<string, Record<string, unknown>>)[bug]!;
  return { nights: num(v.nights) ?? 0, foundAgain: num(v.foundAgain) ?? 0 };
}

function closedLine(entries: readonly LogEntry[], close: LogEntry): string {
  const bug = close.bug!;
  const label = bugLabel(bug);
  const commit = str(field(close, "commit"));
  const how = close.result === "committed" ? `fixed${commit ? ` in ${commit.slice(0, 12)}` : ""}` : `closed as already fixed${commit ? ` (by ${commit.slice(0, 12)})` : ""}`;
  const re = entries.find((e) => e.step === "bug" && e.result === "reopened" && field(e, "of") === bug);
  if (re) {
    const version = str(field(re, "version")) ?? "a version not in the log";
    return `- ${label}: ${how}; found again on ${version}, which holds that commit; reopened as ${bugLabel(re.bug ?? "?")} (found ${num(field(re, "count")) ?? "?"}× in all)`;
  }
  if (close.result !== "already-fixed") return "";
  const seen = notSeenOf(entries, bug);
  if (!seen || seen.nights === 0) return `- ${label}: ${how}; no night has been played since on a version with that commit`;
  if (seen.foundAgain) return `- ${label}: ${how}; found again ${seen.foundAgain}× in ${nightWord(seen.nights)} on versions with that commit, no round left to reopen`;
  return `- ${label}: ${how}; not seen again in ${nightWord(seen.nights)}`;
}

/**
 * What happened to closed bugs afterwards: reopened, or for "already fixed" only
 * the nights played since on versions with the closing commit. Nothing more is claimed.
 */
export function afterCloseSection(entries: readonly LogEntry[]): string[] {
  const closes = entries.filter((e) => e.step === "bug" && e.bug && (e.result === "already-fixed" || e.result === "committed"));
  const lines = closes.map((c) => closedLine(entries, c)).filter(Boolean);
  if (!lines.length) return [];
  return ["## After the close", "", ...lines, ""];
}

interface Side {
  nights: number;
  findings: number;
}

const rate = (s: Side): string => (s.nights ? (Math.round((s.findings * 1_000_000) / s.nights) / 1000).toFixed(1) : "no nights");

/**
 * Findings of each fixed bug's key per 1,000 nights, on versions without the fix and
 * with it. The "play" lines say each batch's version, its nights and the fixes it
 * holds; the "find" lines say their version.
 */
export function fixRatesSection(entries: readonly LogEntry[]): string[] {
  const fixes = fixCommits(entries);
  if (!fixes.length) return [];
  const holds = new Map<string, string[]>();
  for (const e of entries) {
    const v = str(field(e, "version"));
    const h = field(e, "holds");
    if (e.step === "play" && e.result === "batch" && v && Array.isArray(h) && !holds.has(v)) holds.set(v, h.filter((b): b is string => typeof b === "string"));
  }
  const head = ["## Findings per 1,000 nights, before and after each fix", ""];
  if (!holds.size) return [...head, "The log does not say which version each batch played, so this is not in the log.", ""];
  const rows = fixes.map((f) => {
    const key = keyOf(entries, f.bug);
    const before: Side = { nights: 0, findings: 0 };
    const after: Side = { nights: 0, findings: 0 };
    let unknown = 0;
    for (const e of entries) {
      const v = str(field(e, "version"));
      const h = v ? holds.get(v) : undefined;
      if (e.step === "play" && e.result === "batch" && h) (h.includes(f.bug) ? after : before).nights += num(field(e, "nights")) ?? 0;
      if (e.step !== "find" || !key || field(e, "key") !== key) continue;
      if (h) (h.includes(f.bug) ? after : before).findings++;
      else unknown++;
    }
    return `| ${bugLabel(f.bug)} | ${f.commit.slice(0, 12)} | ${before.nights} | ${before.findings} | ${rate(before)} | ${after.nights} | ${after.findings} | ${rate(after)} | ${unknown} |`;
  });
  return [
    ...head,
    "| fix | commit | nights before | findings before | per 1,000 | nights after | findings after | per 1,000 | findings on a version with no play line |",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|",
    ...rows, "",
  ];
}
