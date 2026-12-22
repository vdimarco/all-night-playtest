import type { Situation } from "../bugs/situation.ts";
import type { Recording } from "../record/recording.ts";
import type { Finding } from "../rules/types.ts";

export interface ScanTask {
  seed: number;
  night: number;
  style: string;
}

export interface ScanResult {
  task: ScanTask;
  findings: Finding[];
  /** The situation of each finding, same order. */
  situations: Situation[];
  endPhase: string;
  seconds: number;
  /** Kept only for nights with findings. */
  recording: Recording | null;
}

export interface WorkerData {
  checkout: string;
  cacheDir: string;
}
