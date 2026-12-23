import type { LogEntry } from "../log/runLog.ts";
import { cell } from "./bugs.ts";
import { field, filmOf, str } from "./read.ts";

const reason = (e: LogEntry): string => str(field(e, "reason")) ?? "no reason in the log";

function rejectedLine(e: LogEntry): string | null {
  if (e.step === "judge" && e.result === "rejected") return `${e.bug}: the Judge rejected the fix: ${reason(e)}`;
  if (e.step === "referee" && e.result !== "bug" && e.result !== "unavailable") return `${e.bug}: the Referee said ${e.result}: ${reason(e)}`;
  if (e.step === "bug" && e.result === "set-aside") return `${e.bug}: set aside after errors: ${str(field(e, "error")) ?? "no error in the log"}`;
  if (e.step === "bug" && e.result === "out-of-attempts") return `${e.bug}: out of Fixer attempts`;
  return null;
}

export function rejectedSection(entries: readonly LogEntry[]): string[] {
  const out = entries.flatMap((e) => {
    const line = rejectedLine(e);
    return line ? [`- ${cell(line)}`] : [];
  });
  return ["## Rejected", "", ...(out.length ? out : ["Nothing was rejected."]), ""];
}

const sonarOf = (e: LogEntry): unknown => {
  const checks = field(e, "checks") as Record<string, unknown> | undefined;
  return checks?.sonar ?? checks?.["sonar.result"];
};

/** A Fixer start with no end line from the same run: the process died during it. */
function unfinishedRuns(entries: readonly LogEntry[]): string[] {
  const ended = new Set(entries.filter((e) => e.step === "fix" && e.result !== "start").map((e) => `${e.bug}/${String(field(e, "run"))}`));
  return entries
    .filter((e) => e.step === "fix" && e.result === "start" && !ended.has(`${e.bug}/${String(field(e, "run"))}`))
    .map((e) => `${e.bug}: Fixer run ${str(field(e, "run")) ?? "?"} has no end line, so its result was never checked`);
}

/** Referee calls that failed, per bug: each was no verdict, so the bug went back to wait. */
function refereeFailures(entries: readonly LogEntry[]): string[] {
  const byBug = new Map<string, { n: number; last: string }>();
  for (const e of entries) {
    if (e.step !== "referee" || e.result !== "unavailable") continue;
    const b = byBug.get(e.bug ?? "?") ?? { n: 0, last: "" };
    byBug.set(e.bug ?? "?", { n: b.n + 1, last: str(field(e, "error")) ?? "no error in the log" });
  }
  return [...byBug].map(([bug, b]) => `${bug}: the Referee call failed ${b.n} time${b.n === 1 ? "" : "s"} (referee unavailable), last: ${b.last}`);
}

/** One line for each bug whose film was asked for and not made. */
function filmGaps(entries: readonly LogEntry[]): string[] {
  const bugs = [...new Set(entries.flatMap((e) => (e.step === "film" && e.bug ? [e.bug] : [])))];
  return bugs.flatMap((bug) => {
    const f = filmOf(entries.filter((e) => e.bug === bug));
    if (f.made || !f.last) return [];
    if (f.last.result === "planned") return [`${bug}: the film was planned, not filmed yet`];
    return [`${bug}: the film was not made (${f.last.result}${f.why ? `: ${f.why}` : ""})`];
  });
}

function notChecked(entries: readonly LogEntry[], cutOff: number): string[] {
  const judged = entries.filter((e) => e.step === "judge");
  const sonar = judged.filter((e) => sonarOf(e) === "not checked").map((e) => `${e.bug}: SonarQube was not checked on the fix (${e.result})`);
  const films = filmGaps(entries);
  const out = [...sonar, ...films, ...refereeFailures(entries), ...unfinishedRuns(entries)];
  if (!judged.length) out.push("No fix reached the Judge, so no fix was checked, SonarQube included.");
  if (cutOff) out.push(`${cutOff} cut-off log line${cutOff === 1 ? " was" : "s were"} skipped; what ${cutOff === 1 ? "it" : "they"} said is not in this report.`);
  return out;
}

export function notCheckedSection(entries: readonly LogEntry[], cutOff: number): string[] {
  const out = notChecked(entries, cutOff).map((l) => `- ${cell(l)}`);
  return ["## Not checked", "", ...(out.length ? out : ["Everything the log names was checked."]), ""];
}
