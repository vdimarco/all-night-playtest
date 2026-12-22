import type { LogEntry } from "../log/runLog.ts";
import { duration, field, msOf, str } from "./read.ts";

/** How the run stands at the log's last line. */
export type RunEnd =
  | { kind: "stopped"; time: string; reason: string | null }
  | { kind: "crashed"; time: string; error: string | null }
  | { kind: "running"; time: string }
  | { kind: "no-night"; time: string };

const isNight = (e: LogEntry) => e.step === "night";

/** The last night line decides: a stop or a crash ends the run; a start or resume after it means it is still going. */
export function runEnd(entries: readonly LogEntry[]): RunEnd {
  const last = entries.at(-1)!;
  const night = entries.findLast(isNight);
  if (!night) return { kind: "no-night", time: last.time };
  if (night.result === "stop" || night.result === "end") return { kind: "stopped", time: night.time, reason: str(field(night, "reason")) };
  if (night.result === "crashed") return { kind: "crashed", time: night.time, error: str(field(night, "error")) };
  return { kind: "running", time: last.time };
}

function endLine(end: RunEnd): string {
  switch (end.kind) {
    case "stopped":
      return `- End: ${end.time} (stopped${end.reason ? `: ${end.reason}` : ""})`;
    case "crashed":
      return `- End: crashed at ${end.time}${end.error ? `: ${end.error}` : ""}`;
    case "running":
      return `- End: still running at ${end.time}`;
    case "no-night":
      return `- End: last log line at ${end.time} (no night was started in this log)`;
  }
}

function lengthLine(first: LogEntry, end: RunEnd): string {
  const a = msOf(first);
  const b = Date.parse(end.time);
  if (a === null || Number.isNaN(b)) return "- Length: not in the log (a time is not a date)";
  return `- Length: ${duration(b - a)}${end.kind === "running" ? " so far" : ""}`;
}

/** Longest gap between two heartbeat lines, in log order. */
function heartbeatLine(entries: readonly LogEntry[]): string {
  const beats = entries.filter((e) => e.step === "heartbeat").flatMap((e) => (msOf(e) === null ? [] : [e]));
  if (beats.length < 2) return `- Longest gap between heartbeats: not in the log (${beats.length} heartbeat line${beats.length === 1 ? "" : "s"})`;
  let best = { gap: -1, from: beats[0]!, to: beats[1]! };
  for (let k = 1; k < beats.length; k++) {
    const gap = msOf(beats[k]!)! - msOf(beats[k - 1]!)!;
    if (gap > best.gap) best = { gap, from: beats[k - 1]!, to: beats[k]! };
  }
  return `- Longest gap between heartbeats: ${duration(best.gap)} (${best.from.time} to ${best.to.time})`;
}

export function runSection(entries: readonly LogEntry[]): string[] {
  const end = runEnd(entries);
  return ["## Run", "", `- Start: ${entries[0]!.time}`, endLine(end), lengthLine(entries[0]!, end), heartbeatLine(entries), ""];
}

interface Proc {
  pid: number;
  first: string;
  last: string;
  ended: string;
}

/** How a process's lines end: its own stop or crash line, else nothing (killed, or still running). */
function endedBy(last: LogEntry | undefined): string {
  if (last?.result === "stop") return `stopped (${str(field(last, "reason")) ?? "no reason in the log"})`;
  if (last?.result === "crashed") return "crashed";
  return "no stop line";
}

function processes(entries: readonly LogEntry[]): Proc[] {
  const out = new Map<number, Proc>();
  for (const e of entries) {
    const p = out.get(e.pid) ?? { pid: e.pid, first: e.time, last: e.time, ended: "" };
    p.last = e.time;
    out.set(e.pid, p);
  }
  for (const p of out.values()) p.ended = endedBy(entries.findLast((e) => e.pid === p.pid && isNight(e)));
  return [...out.values()];
}

export function processSection(entries: readonly LogEntry[]): string[] {
  const rows = processes(entries).map((p) => `| ${p.pid} | ${p.first} | ${p.last} | ${p.ended} |`);
  return ["## Processes", "", "| pid | first line | last line | ended |", "|---:|---|---|---|", ...rows, ""];
}
