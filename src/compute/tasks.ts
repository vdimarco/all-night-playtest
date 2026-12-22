import { DEFAULT_CACHE, type LoadedGame, loadGame } from "../game/loader.ts";
import type { Recording } from "../record/recording.ts";
import { placeMap } from "../referee/context.ts";
import type { Finding } from "../rules/types.ts";
import { replay } from "../run/night.ts";
import { CheckpointReplayer } from "../shrink/checkpoints.ts";
import { type ShrinkLimits, type ShrinkResult, shrink } from "../shrink/shrink.ts";

/**
 * The long computations of a bug, each run in a worker thread so the main
 * thread only coordinates: its timers (heartbeat, lease renewal) keep firing.
 */
export type ComputeTask =
  | { kind: "findings"; checkout: string; cacheDir?: string; recording: Recording }
  | { kind: "shrink"; checkout: string; cacheDir?: string; recording: Recording; finding: Finding; limits: Partial<ShrinkLimits> }
  | { kind: "place-map"; checkout: string; cacheDir?: string; recording: Recording; finding: Finding }
  | { kind: "breaks-near"; checkout: string; cacheDir?: string; recordings: Recording[]; finding: Finding; metres: number }
  | { kind: "sleep"; ms: number };

export interface ComputeResults {
  findings: Finding[];
  shrink: ShrinkResult;
  "place-map": string;
  /** For each recording: does it break the finding's rule within `metres` of its place. */
  "breaks-near": boolean[];
  sleep: number;
}

export type ResultOf<T extends ComputeTask> = ComputeResults[T["kind"]];

const gameOf = (t: { checkout: string; cacheDir?: string }): Promise<LoadedGame> => loadGame(t.checkout, t.cacheDir ?? DEFAULT_CACHE);

const near = (f: Finding, want: Finding, metres: number): boolean =>
  f.rule === want.rule && Math.hypot(f.position.x - want.position.x, f.position.z - want.position.z) <= metres;

/** Busy-waits: a stand-in for a long computation in tests. */
function spin(ms: number): number {
  const end = performance.now() + ms;
  let n = 0;
  while (performance.now() < end) n++;
  return n;
}

/** Run one task here, in whichever thread calls it. */
export async function runTask(t: ComputeTask): Promise<ComputeResults[ComputeTask["kind"]]> {
  switch (t.kind) {
    case "findings":
      return replay(t.recording, await gameOf(t)).findings;
    case "shrink": {
      return shrink(t.recording, t.finding, new CheckpointReplayer(await gameOf(t)), t.limits);
    }
    case "place-map":
      return placeMap(t.recording, await gameOf(t), t.finding);
    case "breaks-near": {
      const g = await gameOf(t);
      return t.recordings.map((r) => replay(r, g).findings.some((f) => near(f, t.finding, t.metres)));
    }
    case "sleep":
      return spin(t.ms);
  }
}
