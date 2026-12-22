import { parentPort, workerData } from "node:worker_threads";
import { situate } from "../bugs/situate.ts";
import { loadGame } from "../game/loader.ts";
import { styleByName } from "../players/settings.ts";
import { VitalsMeter } from "../judge/vitals.ts";
import { playNight } from "../run/night.ts";
import type { ScanResult, ScanTask, WorkerData } from "./types.ts";

/** A scan worker: loads the game once, then plays each task it is sent. */
async function main() {
  const port = parentPort;
  if (!port) throw new Error("scan worker must run in a worker thread");
  const data = workerData as WorkerData;
  const game = await loadGame(data.checkout, data.cacheDir);
  port.on("message", (task: ScanTask | null) => {
    if (task === null) {
      port.close();
      return;
    }
    const meter = data.vitals ? new VitalsMeter() : null;
    const r = playNight(game, { seed: task.seed, night: task.night, style: task.settings ? { name: task.style, settings: task.settings } : styleByName(task.style), ...(meter ? { observe: (f) => meter.observe(f) } : {}) });
    const result: ScanResult = {
      task,
      findings: r.findings,
      situations: situate(r.recording, game, r.findings),
      endPhase: r.endPhase,
      seconds: r.seconds,
      recording: r.findings.length ? r.recording : null,
      ...(meter ? { vitals: meter.v } : {}),
    };
    port.postMessage(result);
  });
  port.postMessage("ready");
}

void main();
