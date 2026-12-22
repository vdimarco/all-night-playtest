import { parentPort, workerData } from "node:worker_threads";
import { type ComputeTask, runTask } from "./tasks.ts";

/** One task per worker: run it, post the answer or the error's message, and end. */
async function main(): Promise<void> {
  const port = parentPort;
  if (!port) throw new Error("the compute worker must run in a worker thread");
  try {
    port.postMessage({ ok: true, value: await runTask(workerData as ComputeTask) });
  } catch (e) {
    port.postMessage({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
}

void main();
