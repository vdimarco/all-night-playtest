import { Worker } from "node:worker_threads";
import type { Recording } from "../record/recording.ts";
import type { Finding } from "../rules/types.ts";
import type { ComputeTask, ResultOf } from "./tasks.ts";

type Answer = { ok: true; value: unknown } | { ok: false; error: string };

/** Run one long computation in its own worker thread. The main thread only waits for the answer. */
export function compute<T extends ComputeTask>(task: T): Promise<ResultOf<T>> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { workerData: task });
    let answered = false;
    worker.once("message", (a: Answer) => {
      answered = true;
      if (a.ok) resolve(a.value as ResultOf<T>);
      else reject(new Error(a.error));
    });
    worker.once("error", (e) => {
      answered = true;
      reject(e);
    });
    worker.once("exit", (code) => {
      if (!answered) reject(new Error(`${task.kind} worker ended with code ${code} and no answer`));
    });
  });
}

/** Split a list into `parts` nearly equal slices, in order. */
export function slices<T>(list: readonly T[], parts: number): T[][] {
  const n = Math.max(1, Math.min(parts, list.length));
  const size = Math.ceil(list.length / n);
  return Array.from({ length: n }, (_, k) => list.slice(k * size, (k + 1) * size)).filter((s) => s.length);
}

/** For each recording, whether it breaks the finding's rule near its place: spread over `workers` threads. */
export async function breaksNear(checkout: string, cacheDir: string, recordings: Recording[], finding: Finding, metres: number, workers: number): Promise<boolean[]> {
  const parts = await Promise.all(slices(recordings, workers).map((part) => compute({ kind: "breaks-near", checkout, cacheDir, recordings: part, finding, metres })));
  return parts.flat();
}
