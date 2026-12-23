import type { LogEntry } from "../log/runLog.ts";
import { byCodeUnit } from "../util/order.ts";
import { add, counts, field, num, ruleOf, str } from "./read.ts";

const sorted = (m: Map<string, number>): [string, number][] => [...m].sort((a, b) => byCodeUnit(a[0], b[0]));

/** Lines that say nights were played: the night's batches and the scan command. */
const isPlayed = (e: LogEntry) => (e.step === "play" && e.result === "batch") || (e.step === "scan" && e.result === "done");

interface Nights {
  total: number;
  perStyle: Map<string, number>;
  /** Nights from lines that do not say their styles. */
  noStyle: number;
  /** Nights of batches that failed and were skipped. */
  skipped: number;
}

export function nights(entries: readonly LogEntry[]): Nights {
  const out: Nights = { total: 0, perStyle: new Map(), noStyle: 0, skipped: 0 };
  for (const e of entries) {
    if (e.step === "play" && e.result === "error") out.skipped += (num(field(e, "next")) ?? 0) - (num(field(e, "from")) ?? 0);
    if (!isPlayed(e)) continue;
    const n = num(field(e, "nights")) ?? 0;
    const styles = counts(field(e, "perStyle"));
    out.total += n;
    for (const [style, k] of styles) add(out.perStyle, style, k);
    if (!styles.length) out.noStyle += n;
  }
  return out;
}

export function nightsSection(entries: readonly LogEntry[]): string[] {
  const n = nights(entries);
  const lines = ["## Nights played", "", `- Total: ${n.total}`];
  for (const [style, k] of sorted(n.perStyle)) lines.push(`- ${style}: ${k}`);
  if (n.noStyle) lines.push(`- style not in the log: ${n.noStyle}`);
  if (n.skipped) lines.push(`- Skipped after a batch error: ${n.skipped}`);
  return [...lines, ""];
}

export function rulesSection(entries: readonly LogEntry[]): string[] {
  const found = new Map<string, number>();
  const bugs = new Map<string, number>();
  for (const e of entries) {
    if (e.step !== "find") continue;
    const rule = ruleOf(e) ?? "rule not in the log";
    add(found, rule);
    if (e.result === "new") add(bugs, rule);
  }
  if (!found.size) return ["## Findings per rule", "", "No finding in the log.", ""];
  const rows = sorted(found).map(([rule, k]) => `| ${rule} | ${k} | ${bugs.get(rule) ?? 0} |`);
  return ["## Findings per rule", "", "| rule | findings | bugs |", "|---|---:|---:|", ...rows, ""];
}

interface NightCap {
  label: string;
  runs: number;
  cap: number | null;
  capReached: boolean;
  unavailable: number;
  usageLimit: number;
}

const isCapLine = (e: LogEntry) => e.step === "fix" && (e.result === "cap" || e.result === "cap-reached");

function capOf(part: readonly LogEntry[]): NightCap {
  const fix = part.filter((e) => e.step === "fix");
  const capped = part.filter((e) => (e.step === "night" && (e.result === "start" || e.result === "resume")) || isCapLine(e));
  const cap = capped.map((e) => num(field(e, "runsPerNight"))).findLast((v) => v !== null) ?? null;
  const unavailable = fix.filter((e) => e.result === "unavailable");
  return {
    label: part[0]?.step === "night" && part[0].result === "start" ? `night of ${str(field(part[0], "date")) ?? part[0].time}` : "before any night start",
    runs: fix.filter((e) => e.result === "start").length,
    cap,
    capReached: fix.some(isCapLine),
    unavailable: unavailable.length,
    usageLimit: unavailable.filter((e) => field(e, "usageLimit") === true).length,
  };
}

/** The log split at each night start; lines before the first start make their own part only when a Fixer ran there. */
function nightParts(entries: readonly LogEntry[]): LogEntry[][] {
  const parts: LogEntry[][] = [[]];
  for (const e of entries) {
    if (e.step === "night" && e.result === "start") parts.push([]);
    parts.at(-1)!.push(e);
  }
  return parts.filter((p, k) => k > 0 || p.some((e) => e.step === "fix"));
}

function capLine(c: NightCap): string {
  const used = c.cap === null ? `${c.runs} (cap not in the log)` : `${c.runs} of ${c.cap}`;
  const limit = c.unavailable ? `; provider not there ${c.unavailable} times, ${c.usageLimit} of them a usage limit` : "; usage limit not reached";
  return `- ${c.label}: Fixer runs ${used}; cap ${c.capReached ? "reached" : "not reached"}${limit}`;
}

export function capSection(entries: readonly LogEntry[]): string[] {
  const parts = nightParts(entries);
  if (!parts.length) return ["## Fixer runs", "", "No night and no Fixer run in the log.", ""];
  return ["## Fixer runs", "", ...parts.map((p) => capLine(capOf(p))), ""];
}
