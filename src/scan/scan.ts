import { Worker } from "node:worker_threads";
import { DEFAULT_CACHE, loadGame } from "../game/loader.ts";
import { RULE_NAMES, type RuleName } from "../rules/types.ts";
import { byCodeUnit } from "../util/order.ts";
import type { ScanResult, ScanTask, WorkerData } from "./types.ts";

/** Written by `npm run scan -- --out-dir`: one line per night with findings, read by `npm run bugs`. */
export const FINDINGS_FILE = "findings.jsonl";

export interface ScanOptions {
  checkout: string;
  seeds: number[];
  nights: number[];
  styles: string[];
  /** Exactly these nights, instead of every seed, night and style. */
  tasks?: ScanTask[];
  workers?: number;
  cacheDir?: string;
  /** Measure each night's vitals too. */
  vitals?: boolean;
  /** Called for each night as it finishes. */
  onResult?: (r: ScanResult) => void;
}

export interface ScanSummary {
  nights: number;
  wallSeconds: number;
  nightsPerSecond: number;
  /** Findings per rule, every rule listed. */
  perRule: Record<RuleName, number>;
  endPhases: Record<string, number>;
  results: ScanResult[];
  /** The game version the scan loaded: its short commit, or "unknown". */
  commit: string;
}

export function scanTasks(seeds: number[], nights: number[], styles: string[]): ScanTask[] {
  const tasks: ScanTask[] = [];
  for (const seed of seeds) for (const night of nights) for (const style of styles) tasks.push({ seed, night, style });
  return tasks;
}

/** One worker thread pulling tasks from a shared list until it is empty. */
function runWorker(data: WorkerData, tasks: ScanTask[], results: ScanResult[], onResult?: (r: ScanResult) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { workerData: data });
    const sendNext = () => worker.postMessage(tasks.shift() ?? null);
    worker.on("message", (msg: ScanResult | "ready") => {
      if (msg !== "ready") {
        results.push(msg);
        onResult?.(msg);
      }
      sendNext();
    });
    worker.on("error", reject);
    worker.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`scan worker exited with code ${code}`))));
  });
}

function summarize(results: ScanResult[], wallSeconds: number, commit: string): ScanSummary {
  const perRule = Object.fromEntries(RULE_NAMES.map((r) => [r, 0])) as Record<RuleName, number>;
  const endPhases: Record<string, number> = {};
  for (const r of results) {
    for (const f of r.findings) perRule[f.rule]++;
    endPhases[r.endPhase] = (endPhases[r.endPhase] ?? 0) + 1;
  }
  // Same order whatever order the workers finished in.
  results.sort((a, b) => a.task.seed - b.task.seed || a.task.night - b.task.night || byCodeUnit(a.task.style, b.task.style));
  return { nights: results.length, wallSeconds, nightsPerSecond: results.length / wallSeconds, perRule, endPhases, results, commit };
}

/** Play every seed, night and style across worker threads. */
export async function scan(opts: ScanOptions): Promise<ScanSummary> {
  const cacheDir = opts.cacheDir ?? DEFAULT_CACHE;
  const loaded = await loadGame(opts.checkout, cacheDir); // bundle once, before the workers start
  const tasks = opts.tasks ? [...opts.tasks] : scanTasks(opts.seeds, opts.nights, opts.styles);
  const count = Math.max(1, Math.min(opts.workers ?? 4, tasks.length));
  const results: ScanResult[] = [];
  const data: WorkerData = { checkout: loaded.checkout, cacheDir, ...(opts.vitals ? { vitals: true } : {}) };
  const t0 = performance.now();
  await Promise.all(Array.from({ length: count }, () => runWorker(data, tasks, results, opts.onResult)));
  return summarize(results, (performance.now() - t0) / 1000, loaded.commit);
}
