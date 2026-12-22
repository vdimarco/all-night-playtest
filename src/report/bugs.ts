import type { LogEntry } from "../log/runLog.ts";
import { field, num, ruleOf, str } from "./read.ts";

/** What the bug loop writes when a bug is finished. */
const OUTCOMES = new Set(["committed", "rejected", "already-fixed", "not-a-bug", "needs-v", "out-of-attempts", "set-aside"]);

const FIX_ENDS = new Set(["done", "failed", "timed_out", "cancelled", "unavailable"]);

const NOT_IN_LOG = "not in the log";

/** A table cell: one line, no pipes. */
export const cell = (text: string): string => text.replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();

const bugNumber = (bug: string): number => Number(/\d+/.exec(bug)?.[0] ?? Number.MAX_SAFE_INTEGER);

/** Every bug the log names, in number order. */
export function bugsIn(entries: readonly LogEntry[]): string[] {
  const set = new Set(entries.flatMap((e) => (e.bug ? [e.bug] : [])));
  return [...set].sort((a, b) => bugNumber(a) - bugNumber(b) || (a < b ? -1 : a > b ? 1 : 0));
}

/** The finished outcome, or how an unfinished bug was left. */
export function statusOf(own: readonly LogEntry[]): string {
  const done = own.findLast((e) => e.step === "bug" && OUTCOMES.has(e.result));
  if (done) return done.result === "committed" ? "fixed" : done.result;
  const last = own.findLast((e) => e.step === "bug");
  return `NOT FIXED (open${last ? `, last: ${last.result}` : ", never worked on"})`;
}

function seedNight(own: readonly LogEntry[]): string {
  const f = own.find((e) => e.step === "find");
  const seed = num(field(f, "seed"));
  const night = num(field(f, "night"));
  if (seed === null || night === null) return NOT_IN_LOG;
  const times = own.filter((e) => e.step === "find").length;
  return `seed ${seed}, night ${night}, ${str(field(f, "style")) ?? "style not in the log"}; found ${times}×`;
}

/** The shrunk finding's numbers, else the first sighting's. */
function measured(own: readonly LogEntry[]): string {
  const has = (e: LogEntry) => num(field(e, "findingSeconds")) !== null;
  const shrunk = own.findLast((e) => e.step === "shrink" && e.result === "done" && has(e));
  const src = shrunk ?? own.find((e) => e.step === "find" && has(e));
  if (!src) return NOT_IN_LOG;
  const detail = str(field(src, "detail"));
  return `${num(field(src, "findingSeconds"))} s${detail ? `: ${detail}` : ""}${shrunk ? "" : " (before shrinking)"}`;
}

function referee(own: readonly LogEntry[]): string {
  const failed = own.filter((e) => e.step === "referee" && e.result === "unavailable").length;
  const r = own.findLast((e) => e.step === "referee" && e.result !== "unavailable");
  if (!r) return failed ? `no answer: referee unavailable ${failed} time${failed === 1 ? "" : "s"}` : "not asked";
  const error = str(field(r, "error"));
  return `${r.result}: ${str(field(r, "reason")) ?? "no reason in the log"}${error ? ` (error: ${error})` : ""}`;
}

function fixRun(start: LogEntry, own: readonly LogEntry[]): string {
  const run = str(field(start, "run")) ?? "?";
  const end = own.findLast((e) => e.step === "fix" && FIX_ENDS.has(e.result) && field(e, "run") === run);
  const attempt = num(field(start, "attempt"));
  const head = `${run}${attempt === null ? "" : ` attempt ${attempt}`}`;
  if (!end) return `${head}: no end line`;
  const secs = num(field(end, "seconds"));
  return `${head}: ${end.result}, session ${end.session ?? NOT_IN_LOG}${secs === null ? "" : `, ${secs} s`}`;
}

function fixer(own: readonly LogEntry[]): string {
  const starts = own.filter((e) => e.step === "fix" && e.result === "start");
  return starts.length ? starts.map((s) => fixRun(s, own)).join("; ") : "none";
}

/** The Judge's numbers without the timings, in the order it logged them. */
function judgeNumbers(e: LogEntry): string {
  const checks = field(e, "checks");
  if (typeof checks !== "object" || checks === null) return "";
  const kept = Object.entries(checks).filter(([k]) => !k.endsWith(".ms") && k !== "totalMs");
  return kept.map(([k, v]) => `${k}=${String(v)}`).join(", ");
}

function judge(own: readonly LogEntry[]): string {
  const all = own.filter((e) => e.step === "judge");
  if (!all.length) return "not judged";
  return all.map((e) => {
    const nums = judgeNumbers(e);
    return `${e.result}: ${str(field(e, "reason")) ?? "no reason in the log"}${nums ? ` [${nums}]` : ""}`;
  }).join("; ");
}

function commit(own: readonly LogEntry[]): string {
  const c = own.findLast((e) => e.step === "commit" && str(field(e, "commit")));
  return c ? str(field(c, "commit"))! : "none";
}

function film(own: readonly LogEntry[]): string {
  const f = own.findLast((e) => e.step === "film");
  if (!f) return "none";
  const file = str(field(f, "file")) ?? NOT_IN_LOG;
  return f.result === "done" ? file : `not filmed (${f.result}: ${file})`;
}

export interface BugRow {
  bug: string;
  status: string;
  cells: string[];
}

export function bugRow(entries: readonly LogEntry[], bug: string): BugRow {
  const own = entries.filter((e) => e.bug === bug);
  const rule = own.map(ruleOf).find((r) => r !== null) ?? NOT_IN_LOG;
  const status = statusOf(own);
  return { bug, status, cells: [bug, status, rule, seedNight(own), measured(own), referee(own), fixer(own), judge(own), commit(own), film(own)].map(cell) };
}

const HEAD = ["bug", "status", "rule", "seed and night", "measured", "Referee", "Fixer runs", "Judge", "commit", "film"];

export function bugsSection(entries: readonly LogEntry[]): string[] {
  const rows = bugsIn(entries).map((b) => bugRow(entries, b));
  if (!rows.length) return ["## Bugs", "", "No bug in the log.", ""];
  const tally = new Map<string, number>();
  for (const r of rows) tally.set(r.status, (tally.get(r.status) ?? 0) + 1);
  const summary = [...tally].map(([s, n]) => `${n} ${s}`).join(", ");
  return [
    "## Bugs", "", `${rows.length} bugs: ${summary}.`, "",
    `| ${HEAD.join(" | ")} |`, `|${HEAD.map(() => "---").join("|")}|`,
    ...rows.map((r) => `| ${r.cells.join(" | ")} |`), "",
  ];
}
