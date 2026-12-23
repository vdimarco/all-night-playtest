import { MATHS_VERSION } from "../game/math.ts";

export { MATHS_VERSION };
import type { PlayerInput } from "../game/types.ts";
import { type StyleSettings, validateSettings } from "../players/settings.ts";
import { freshNumber, NAME_RE, rebuilt } from "../safety/fresh.ts";
import { COMMIT_RE } from "../safety/programs.ts";

/** 2: played with the same-everywhere maths of src/game/math.ts, named in `maths`. */
export const FORMAT_VERSION = 2;

/** One run of equal inputs: [steps, throttle, steer, handbrake, swap, exit], flags as 0 or 1. */
export type InputRun = [number, number, number, 0 | 1, 0 | 1, 0 | 1];

export interface Recording {
  format: number;
  /** The maths the game was played with (MATHS_VERSION). */
  maths: string;
  gameCommit: string;
  seed: number;
  night: number;
  jobIndex: number;
  /** Step length in seconds. */
  dt: number;
  style: { name: string; settings: StyleSettings };
  /** Total steps played; equals the sum of the run lengths. */
  steps: number;
  inputs: InputRun[];
}

/** Throttle and steer are kept to two decimals, so the saved value is the played value. */
export const roundAxis = (v: number): number => {
  const r = Math.round(Math.max(-1, Math.min(1, v)) * 100) / 100;
  return r === 0 ? 0 : r; // no -0 in the file
};

/** The exact input the game gets: axes rounded, flags as booleans. */
export function normalizeInput(i: PlayerInput): Required<PlayerInput> {
  return {
    throttle: roundAxis(i.throttle),
    steer: roundAxis(i.steer),
    handbrake: !!i.handbrake,
    swap: !!i.swap,
    exit: !!i.exit,
  };
}

const flag = (b: boolean): 0 | 1 => (b ? 1 : 0);

function sameRun(run: InputRun, i: Required<PlayerInput>): boolean {
  return run[1] === i.throttle && run[2] === i.steer && run[3] === flag(i.handbrake) && run[4] === flag(i.swap) && run[5] === flag(i.exit);
}

/** Builds the run-length list while a night is played. */
export class InputRecorder {
  readonly runs: InputRun[] = [];
  steps = 0;

  push(input: Required<PlayerInput>): void {
    this.steps++;
    const last = this.runs[this.runs.length - 1];
    if (last && sameRun(last, input)) {
      last[0]++;
      return;
    }
    this.runs.push([1, input.throttle, input.steer, flag(input.handbrake), flag(input.swap), flag(input.exit)]);
  }
}

/** Every input of a recording, one per step, in order. */
export function* expandInputs(runs: readonly InputRun[]): Generator<Required<PlayerInput>> {
  for (const [count, throttle, steer, handbrake, swap, exit] of runs) {
    const input = { throttle, steer, handbrake: handbrake === 1, swap: swap === 1, exit: exit === 1 };
    for (let k = 0; k < count; k++) yield input;
  }
}

/** Join neighbouring runs that hold the same input. */
export function mergeRuns(runs: readonly InputRun[]): InputRun[] {
  const out: InputRun[] = [];
  for (const run of runs) {
    const last = out[out.length - 1];
    if (last && last.slice(1).every((v, k) => v === run[k + 1])) last[0] += run[0];
    else out.push([...run]);
  }
  return out;
}

/** The same recording with new inputs; the step count follows them. */
export function withInputs(rec: Recording, runs: readonly InputRun[]): Recording {
  const inputs = mergeRuns(runs.filter((r) => r[0] > 0));
  return { ...rec, inputs, steps: inputs.reduce((sum, r) => sum + r[0], 0) };
}

/** The first `steps` steps of a recording. */
export function truncate(rec: Recording, steps: number): Recording {
  const runs: InputRun[] = [];
  let left = steps;
  for (const run of rec.inputs) {
    if (left <= 0) break;
    const n = Math.min(run[0], left);
    runs.push([n, run[1], run[2], run[3], run[4], run[5]]);
    left -= n;
  }
  return withInputs(rec, runs);
}

function isRun(r: unknown): r is InputRun {
  if (!Array.isArray(r) || r.length !== 6) return false;
  const [n, t, s, ...flags] = r as unknown[];
  const axis = (v: unknown) => typeof v === "number" && v >= -1 && v <= 1 && roundAxis(v) === v;
  return Number.isInteger(n) && (n as number) > 0 && axis(t) && axis(s) && flags.every((f) => f === 0 || f === 1);
}

/** A style name: lower case words joined by hyphens. */
export const STYLE_NAME_RE = /^[a-z][a-z0-9-]{0,39}$/;

function numberField(r: Partial<Recording>, k: "seed" | "night" | "jobIndex" | "dt" | "steps"): number {
  const n = freshNumber(r[k]);
  if (n === null) throw new Error(`recording field ${k} is missing or not a number`);
  return n;
}

function commitField(v: unknown): string {
  if (v === "unknown") return "unknown";
  const commit = rebuilt(v, COMMIT_RE, HEX);
  if (commit === null) throw new Error("recording field gameCommit is missing or not a commit");
  return commit;
}

const HEX = "0123456789abcdef";
const flagOf = (f: 0 | 1): 0 | 1 => (f === 1 ? 1 : 0);
const freshRun = (r: InputRun): InputRun => [freshNumber(r[0])!, freshNumber(r[1])!, freshNumber(r[2])!, flagOf(r[3]), flagOf(r[4]), flagOf(r[5])];

/** Format 1, another format, or other maths: refused, naming only checked values. */
function checkVersions(r: Partial<Recording>): void {
  if (r.format === 1) throw new Error("recording format 1 was played with the engine's own Math functions and no longer replays exactly; play it again with this version");
  if (r.format !== FORMAT_VERSION) throw new Error(`recording format ${freshNumber(r.format) ?? "missing"} is not ${FORMAT_VERSION}`);
  if (r.maths !== MATHS_VERSION) {
    const maths = rebuilt(r.maths, NAME_RE) ?? "missing or not a name";
    throw new Error(`recording maths ${maths} is not ${MATHS_VERSION}; it no longer replays exactly`);
  }
}

/**
 * Check a parsed file is a recording this version can play. Throws with the reason when not.
 * The recording is built anew from the checked fields, so what is printed from it is
 * never raw file content.
 */
export function parseRecording(text: string): Recording {
  const r = JSON.parse(text) as Partial<Recording>;
  checkVersions(r);
  const [seed, night, jobIndex, dt, steps] = (["seed", "night", "jobIndex", "dt", "steps"] as const).map((k) => numberField(r, k)) as [number, number, number, number, number];
  const gameCommit = commitField(r.gameCommit);
  const name = rebuilt(r.style?.name, STYLE_NAME_RE);
  if (!r.style || name === null) throw new Error("recording field style is missing or badly named");
  if (validateSettings(r.style.settings).length) throw new Error("recording style settings do not match the schema");
  if (!Array.isArray(r.inputs) || !r.inputs.every(isRun)) throw new Error("recording inputs are not valid runs");
  const inputs = r.inputs.map(freshRun);
  const total = inputs.reduce((sum, run) => sum + run[0], 0);
  if (total !== steps) throw new Error(`recording has ${total} input steps but says ${steps}`);
  return { format: FORMAT_VERSION, maths: MATHS_VERSION, gameCommit, seed, night, jobIndex, dt, style: { name, settings: r.style.settings }, steps, inputs };
}
