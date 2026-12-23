import type { LogEntry } from "../log/runLog.ts";
import { field, filmOf, num, ruleOf, str } from "./read.ts";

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
  return `seed ${seed}, night ${night}, ${str(field(f, "style")) ?? "style not in the log"}`;
}

/** How many "find" lines name the bug. */
function timesFound(own: readonly LogEntry[]): string {
  const times = own.filter((e) => e.step === "find").length;
  return times ? `${times}×` : NOT_IN_LOG;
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

function fixRuns(own: readonly LogEntry[]): string[] {
  return own.filter((e) => e.step === "fix" && e.result === "start").map((s) => fixRun(s, own));
}

const yesNo = (v: unknown): string | null => (typeof v === "boolean" ? (v ? "yes" : "no") : null);

/**
 * The Judge's numbers that matter, each only when the log has it: does the bug's
 * recording break the old version, findings on the new one, variations that broke
 * old and new, game tests passed, fresh nights on each version. The rest stays in the log.
 */
function judgeNumbers(e: LogEntry): string {
  const raw = field(e, "checks");
  if (typeof raw !== "object" || raw === null) return "";
  const c = raw as Record<string, unknown>;
  const out: string[] = [];
  const old = yesNo(c["replay.oldBreaks"]);
  if (old) out.push(`breaks the old version: ${old}`);
  const found = num(c["replay.newFindings"]);
  if (found !== null) out.push(`findings on the new one: ${found}`);
  const vars = num(c["variations.variations"]);
  const varsOld = num(c["variations.oldBreaks"]);
  if (vars !== null && varsOld !== null) {
    const varsNew = num(c["variations.firstBad"]) !== null ? "at least 1" : c["variations.ok"] === true ? "0" : NOT_IN_LOG;
    out.push(`variations that broke old / new: ${varsOld} / ${varsNew} of ${vars}`);
  }
  const passed = num(c["tests.passed"]);
  if (passed !== null) out.push(`game tests passed: ${passed}`);
  const nights = num(c["nights.nights"]);
  if (nights !== null) out.push(`fresh nights on each version: ${nights}`);
  return out.join("; ");
}

function judgeLines(own: readonly LogEntry[]): string[] {
  return own.filter((e) => e.step === "judge").map((e) => {
    const nums = judgeNumbers(e);
    return `${e.result}: ${str(field(e, "reason")) ?? "no reason in the log"}${nums ? ` (${nums})` : ""}`;
  });
}

function commit(own: readonly LogEntry[]): string {
  const c = own.findLast((e) => e.step === "commit" && str(field(e, "commit")));
  return c ? str(field(c, "commit"))! : "none";
}

function film(own: readonly LogEntry[]): string {
  const f = filmOf(own);
  if (f.made) return f.made;
  if (!f.last) return "none";
  if (f.last.result === "planned") return "planned, not filmed yet";
  return `not filmed (${f.last.result}: ${f.why ?? NOT_IN_LOG})`;
}

/** What the Referee, the Fixer and the Judge did with a bug; worked is false when none of them, nor the bug loop, touched it. */
export interface BugWork {
  worked: boolean;
  referee: string;
  fixRuns: string[];
  judge: string[];
}

export interface BugRow {
  bug: string;
  status: string;
  cells: string[];
  work: BugWork;
}

const WORK_STEPS = new Set(["bug", "referee", "fix", "judge"]);

export function bugRow(entries: readonly LogEntry[], bug: string): BugRow {
  const own = entries.filter((e) => e.bug === bug);
  const rule = own.map(ruleOf).find((r) => r !== null) ?? NOT_IN_LOG;
  const status = statusOf(own);
  const work = { worked: own.some((e) => WORK_STEPS.has(e.step)), referee: referee(own), fixRuns: fixRuns(own), judge: judgeLines(own) };
  return { bug, status, work, cells: [bug, status, rule, seedNight(own), timesFound(own), measured(own), commit(own), film(own)].map(cell) };
}

const HEAD = ["bug", "status", "rule", "seed and night", "found", "measured", "commit", "film"];

/** One short part per bug that was worked on: the Referee's reason, the Fixer runs, the Judge's result. */
function workPart(r: BugRow): string[] {
  const w = r.work;
  const runs = w.fixRuns.length ? w.fixRuns.map((f) => `- Fixer run ${cell(f)}`) : ["- Fixer runs: none"];
  const judged = w.judge.length ? w.judge.map((j) => `- Judge: ${cell(j)}`) : ["- Judge: not judged"];
  return [`### ${r.bug} (${r.status})`, "", `- Referee: ${cell(w.referee)}`, ...runs, ...judged, ""];
}

export function bugsSection(entries: readonly LogEntry[]): string[] {
  const rows = bugsIn(entries).map((b) => bugRow(entries, b));
  if (!rows.length) return ["## Bugs", "", "No bug in the log.", ""];
  const tally = new Map<string, number>();
  for (const r of rows) tally.set(r.status, (tally.get(r.status) ?? 0) + 1);
  const summary = [...tally].map(([s, n]) => `${n} ${s}`).join(", ");
  const worked = rows.filter((r) => r.work.worked);
  return [
    "## Bugs", "", `${rows.length} bugs: ${summary}.`, "",
    `| ${HEAD.join(" | ")} |`, `|${HEAD.map(() => "---").join("|")}|`,
    ...rows.map((r) => `| ${r.cells.join(" | ")} |`), "",
    ...(worked.length ? ["## Work on each bug", "", "The Judge's full numbers are in the log.", "", ...worked.flatMap(workPart)] : []),
  ];
}
