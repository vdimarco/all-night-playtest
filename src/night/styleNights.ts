import type { LogEntry } from "../log/runLog.ts";
import type { Style } from "../players/settings.ts";
import type { ScanTask } from "../scan/types.ts";
import type { PlayerSettings } from "./settings.ts";

/**
 * The k-th night a style plays: every night number of a seed, then the next seed.
 * Each style counts on its own, so seeds never repeat within a style, and for the
 * built-in styles in a fixed round this is the same order as taskAt.
 */
export function styleTask(p: Pick<PlayerSettings, "firstSeed" | "nights">, style: Style, k: number): ScanTask {
  return { seed: p.firstSeed + Math.floor(k / p.nights.length), night: p.nights[k % p.nights.length]!, style: style.name, settings: style.settings };
}

/** Nights of each style in a list of tasks: the `styles` of a "play" line. */
export function nightsOf(tasks: readonly ScanTask[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of tasks) out[t.style] = (out[t.style] ?? 0) + 1;
  return out;
}

/** Nights style number `j` of `count` got in the first `n` of the old fixed round. */
const roundShare = (n: number, j: number, count: number): number => Math.floor(n / count) + (n % count > j ? 1 : 0);

function addTo(out: Map<string, number>, name: string, n: number): void {
  out.set(name, (out.get(name) ?? 0) + n);
}

function addLine(out: Map<string, number>, data: Record<string, unknown>, builtIns: readonly string[]): void {
  const styles = data.styles;
  if (typeof styles === "object" && styles !== null) {
    for (const [name, n] of Object.entries(styles)) if (typeof n === "number") addTo(out, name, n);
    return;
  }
  // A line from before styles were counted: the built-ins took turns in a fixed round.
  const from = Number(data.from);
  const next = Number(data.next);
  builtIns.forEach((name, j) => addTo(out, name, roundShare(next, j, builtIns.length) - roundShare(from, j, builtIns.length)));
}

/** Nights each style has played, from the "play" lines of the log, so a restart goes on with new seeds. */
export function nightsByStyle(entries: readonly LogEntry[], builtIns: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of entries) {
    if (e.step !== "play" || (e.result !== "batch" && e.result !== "error") || !e.data) continue;
    if (typeof e.data.from === "number" && typeof e.data.next === "number") addLine(out, e.data, builtIns);
  }
  return out;
}
