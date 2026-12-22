import type { LogEntry } from "../log/runLog.ts";
import { cell } from "./bugs.ts";
import { field, str } from "./read.ts";

const reason = (e: LogEntry): string => str(field(e, "reason")) ?? "no reason in the log";

function rejectedLine(e: LogEntry): string | null {
  if (e.step === "judge" && e.result === "rejected") return `${e.bug}: the Judge rejected the fix: ${reason(e)}`;
  if (e.step === "referee" && e.result !== "bug") return `${e.bug}: the Referee said ${e.result}: ${reason(e)}`;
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

function notChecked(entries: readonly LogEntry[], cutOff: number): string[] {
  const judged = entries.filter((e) => e.step === "judge");
  const sonar = judged.filter((e) => sonarOf(e) === "not checked").map((e) => `${e.bug}: SonarQube was not checked on the fix (${e.result})`);
  const films = entries.filter((e) => e.step === "film" && e.result !== "done").map((e) => `${e.bug}: the film was not made (${e.result})`);
  const referee = entries.filter((e) => e.step === "referee" && str(field(e, "error"))).map((e) => `${e.bug}: the Referee had an error: ${str(field(e, "error"))}`);
  const out = [...sonar, ...films, ...referee, ...unfinishedRuns(entries)];
  if (!judged.length) out.push("No fix reached the Judge, so no fix was checked, SonarQube included.");
  if (cutOff) out.push(`${cutOff} cut-off log line${cutOff === 1 ? " was" : "s were"} skipped; what ${cutOff === 1 ? "it" : "they"} said is not in this report.`);
  return out;
}

export function notCheckedSection(entries: readonly LogEntry[], cutOff: number): string[] {
  const out = notChecked(entries, cutOff).map((l) => `- ${cell(l)}`);
  return ["## Not checked", "", ...(out.length ? out : ["Everything the log names was checked."]), ""];
}
