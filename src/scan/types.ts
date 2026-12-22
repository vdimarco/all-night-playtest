import type { Situation } from "../bugs/situation.ts";
import type { Recording } from "../record/recording.ts";
import type { Finding } from "../rules/types.ts";
import type { Vitals } from "../judge/vitals.ts";
import type { StyleSettings } from "../players/settings.ts";

export interface ScanTask {
  seed: number;
  night: number;
  style: string;
  /** The style's settings, for a style the worker cannot look up by name (one the Coach wrote). */
  settings?: StyleSettings;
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
  /** Only when the scan asked for them. */
  vitals?: Vitals;
}

export interface WorkerData {
  checkout: string;
  cacheDir: string;
  /** Measure each night's vitals too (the Judge). */
  vitals?: boolean;
}
