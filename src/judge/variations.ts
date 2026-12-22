import { Rng, seedFrom } from "../players/rng.ts";
import { type InputRun, type Recording, roundAxis, withInputs } from "../record/recording.ts";
import type { Finding } from "../rules/types.ts";

/** Most steps a run is made longer or shorter by: a tenth of a second at 60 Hz. */
export const MAX_SHIFT_STEPS = 6;
/** Most the steering of a run is moved by. */
export const MAX_STEER_NUDGE = 0.1;
/** Only the runs in the last few seconds before the bug are changed, so the variation stays near it. */
export const NEAR_STEPS = 600;

/** Indexes of the runs that start in the `NEAR_STEPS` before `step`. */
function nearRuns(runs: readonly InputRun[], step: number): number[] {
  const out: number[] = [];
  let at = 0;
  runs.forEach((r, k) => {
    if (at <= step && at + r[0] >= step - NEAR_STEPS) out.push(k);
    at += r[0];
  });
  return out;
}

function nudge(run: InputRun, rng: Rng): InputRun {
  const copy: InputRun = [...run];
  if (rng.chance(0.5)) copy[0] = Math.max(1, copy[0] + rng.int(-MAX_SHIFT_STEPS, MAX_SHIFT_STEPS));
  else copy[2] = roundAxis(copy[2] + rng.range(-MAX_STEER_NUDGE, MAX_STEER_NUDGE));
  return copy;
}

/** Variation `k` of the recording: one to three runs near the bug moved a little in timing or steering. */
export function variation(rec: Recording, bugStep: number, k: number): Recording {
  const rng = new Rng(seedFrom("judge-variation", rec.seed, rec.night, k));
  const runs = rec.inputs.map((r): InputRun => [...r]);
  const near = nearRuns(runs, bugStep);
  const changes = rng.int(1, 3);
  for (let c = 0; c < changes && near.length; c++) {
    const at = near[rng.int(0, near.length - 1)]!;
    runs[at] = nudge(runs[at]!, rng);
  }
  return withInputs(rec, runs);
}

export const variations = (rec: Recording, bug: Finding, count: number): Recording[] =>
  Array.from({ length: count }, (_, k) => variation(rec, bug.step, k));
