import type { LogEntry } from "../log/runLog.ts";
import { bugsIn, statusOf } from "./bugs.ts";
import { nights } from "./counts.ts";
import { duration, filmOf, msOf } from "./read.ts";
import { runEnd } from "./run.ts";

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

function runSentence(entries: readonly LogEntry[]): string {
  const end = runEnd(entries);
  const a = msOf(entries[0]!);
  const b = Date.parse(end.time);
  const length = a === null || Number.isNaN(b) ? "for a length not in the log" : `for ${duration(b - a)}`;
  switch (end.kind) {
    case "stopped":
      return `The run went ${length} and stopped${end.reason ? ` (${end.reason})` : ""}.`;
    case "crashed":
      return `The run went ${length} and crashed.`;
    case "running":
      return `The run has gone ${length} and is still running.`;
    case "no-night":
      return `The log covers ${length.replace(/^for /, "")} and starts no night.`;
  }
}

/** Three or four sentences at the top, from the log's numbers only. */
export function summarySection(entries: readonly LogEntry[]): string[] {
  const played = nights(entries).total;
  const findings = entries.filter((e) => e.step === "find").length;
  const bugs = bugsIn(entries);
  const status = bugs.map((b) => statusOf(entries.filter((e) => e.bug === b)));
  const fixed = status.filter((s) => s === "fixed").length;
  const open = status.filter((s) => s.startsWith("NOT FIXED")).length;
  const fixRuns = entries.filter((e) => e.step === "fix" && e.result === "start").length;
  const judged = entries.filter((e) => e.step === "judge");
  const accepted = judged.filter((e) => e.result === "accepted").length;
  const out = [
    runSentence(entries),
    `${plural(played, "night was", "nights were")} played, with ${plural(findings, "finding")} of ${plural(bugs.length, "bug")}.`,
    `${fixed} fixed, ${bugs.length - fixed - open} closed without a fix and ${open} still open; the Fixer ran ${plural(fixRuns, "time")} and the Judge accepted ${accepted} of ${plural(judged.length, "fix", "fixes")} it judged.`,
  ];
  const filmed = [...new Set(entries.flatMap((e) => (e.step === "film" && e.bug ? [e.bug] : [])))];
  if (filmed.length) {
    const made = filmed.filter((b) => filmOf(entries.filter((e) => e.bug === b)).made).length;
    out.push(`Of ${plural(filmed.length, "film")} asked for, ${made} ${made === 1 ? "was" : "were"} made.`);
  }
  return ["## Summary", "", out.join(" "), ""];
}
