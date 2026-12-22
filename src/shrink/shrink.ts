import { isDeepStrictEqual } from "node:util";
import { thingsOf } from "../bugs/situation.ts";
import { type InputRun, type Recording, truncate, withInputs } from "../record/recording.ts";
import type { Finding } from "../rules/types.ts";

export interface ReplayHint {
  /** Play from the night's start, every rule watching from the first step: the final check. */
  full?: boolean;
}

/** Plays a recording and gives its findings: the real game, or a small fake one in tests. */
export type ReplayFn = (rec: Recording, hint?: ReplayHint) => readonly Finding[];

/** A replay function that is told which recording became the best one (to keep its saved states). */
export interface Replayer {
  play: ReplayFn;
  keep?(rec: Recording): void;
}

export interface ShrinkLimits {
  /** Most replays to spend, the final two checks included. */
  maxReplays: number;
  /** Most seconds to spend; the final two checks run even past it. */
  maxSeconds: number;
  /** How far the finding may move and still be in the same place, m. */
  sameMetres?: number;
}

export const DEFAULT_SHRINK_LIMITS: Required<ShrinkLimits> = { maxReplays: 3000, maxSeconds: 300, sameMetres: 8 };

export interface ShrinkResult {
  recording: Recording;
  /** The finding the short recording gives. */
  finding: Finding;
  stepsBefore: number;
  stepsAfter: number;
  runsBefore: number;
  runsAfter: number;
  replays: number;
  seconds: number;
  /** "done" when no smaller recording was found, else the limit that stopped it. */
  stoppedBy: "done" | "replays" | "seconds";
}

/** Same rule, same kind of thing, in the same place. */
export function sameBug(want: Finding, f: Finding, metres: number): boolean {
  if (f.rule !== want.rule || thingsOf(f.who) !== thingsOf(want.who)) return false;
  return Math.hypot(f.position.x - want.position.x, f.position.z - want.position.z) <= metres;
}

/** Replays under the limits, keeping the smallest recording that still gives the bug. */
class Tester {
  replays = 0;
  best: { rec: Recording; finding: Finding };
  private readonly t0 = performance.now();
  private readonly replayer: Replayer;
  private readonly want: Finding;
  private readonly limits: Required<ShrinkLimits>;

  constructor(replayer: Replayer, rec: Recording, want: Finding, limits: Required<ShrinkLimits>) {
    this.replayer = replayer;
    this.want = want;
    this.limits = limits;
    this.best = { rec, finding: want };
  }

  get seconds(): number {
    return (performance.now() - this.t0) / 1000;
  }

  stoppedBy(): "replays" | "seconds" | null {
    if (this.replays >= this.limits.maxReplays - 2) return "replays"; // two left for the final check
    return this.seconds >= this.limits.maxSeconds ? "seconds" : null;
  }

  /** The matching finding, or null. */
  find(rec: Recording, hint?: ReplayHint): Finding | null {
    this.replays++;
    return this.replayer.play(rec, hint).find((f) => sameBug(this.want, f, this.limits.sameMetres)) ?? null;
  }

  /** Keep `rec` when it is shorter or simpler and still gives the bug. */
  try(rec: Recording): boolean {
    if (this.stoppedBy() || rec.steps === 0) return false;
    const f = this.find(rec);
    if (!f) return false;
    this.best = { rec, finding: f };
    this.replayer.keep?.(rec);
    return true;
  }
}

/** The last step a finding covers. */
const endOf = (f: Finding, dt: number): number => f.step + Math.max(0, Math.round(f.seconds / dt) - 1);

/** Cut the end: the shortest prefix that still gives the bug, by bisection. */
function cutEnd(t: Tester): void {
  const rec = t.best.rec;
  let lo = Math.min(t.best.finding.step, rec.steps);
  let hi = rec.steps;
  if (endOf(t.best.finding, rec.dt) < hi && t.try(truncate(rec, endOf(t.best.finding, rec.dt)))) hi = t.best.rec.steps;
  while (lo < hi && !t.stoppedBy()) {
    const mid = Math.floor((lo + hi) / 2);
    if (t.try(truncate(rec, mid))) hi = mid;
    else lo = mid + 1;
  }
}

const NEUTRAL = (n: number): InputRun => [n, 0, 0, 0, 0, 0];
const isNeutral = (runs: readonly InputRun[]): boolean => runs.every((r) => r[1] === 0 && r[2] === 0 && r[3] + r[4] + r[5] === 0);
const stepsIn = (runs: readonly InputRun[]): number => runs.reduce((s, r) => s + r[0], 0);

/** Remove a stretch of runs, or failing that, replace it with no input for as long. */
function tryChunk(t: Tester, runs: readonly InputRun[], i: number, size: number): boolean {
  const before = runs.slice(0, i);
  const chunk = runs.slice(i, i + size);
  const after = runs.slice(i + size);
  if (t.try(withInputs(t.best.rec, [...before, ...after]))) return true;
  return !isNeutral(chunk) && t.try(withInputs(t.best.rec, [...before, NEUTRAL(stepsIn(chunk)), ...after]));
}

/** After a change the bug may come sooner: drop the steps after it. */
function trimTail(t: Tester): void {
  const end = endOf(t.best.finding, t.best.rec.dt);
  if (t.best.rec.steps > end) t.try(truncate(t.best.rec, end));
}

/** One pass over the runs in chunks of `size`; true when any chunk went. A kept change is tried again at the same place. */
function chunkPass(t: Tester, size: number): boolean {
  let changed = false;
  let i = 0;
  while (i < t.best.rec.inputs.length && !t.stoppedBy()) {
    if (tryChunk(t, t.best.rec.inputs, i, size)) {
      changed = true;
      trimTail(t);
    } else i += size;
  }
  return changed;
}

/** The runs that cover steps [from, to), split where a run crosses an edge. */
export function stepsBetween(runs: readonly InputRun[], from: number, to: number): InputRun[] {
  const out: InputRun[] = [];
  let at = 0;
  for (const r of runs) {
    const lo = Math.max(at, from);
    const hi = Math.min(at + r[0], to);
    if (hi > lo) out.push([hi - lo, r[1], r[2], r[3], r[4], r[5]]);
    at += r[0];
  }
  return out;
}

/** Smallest stretch the step passes try, steps: a quarter of a second at 60 Hz. The run passes go finer. */
export const MIN_STRETCH_STEPS = 15;

/** Remove steps [from, to), or failing that, replace them with no input for as long. */
function tryStretch(t: Tester, from: number, to: number): boolean {
  const runs = t.best.rec.inputs;
  const before = stepsBetween(runs, 0, from);
  const chunk = stepsBetween(runs, from, to);
  const after = stepsBetween(runs, to, Number.POSITIVE_INFINITY);
  if (t.try(withInputs(t.best.rec, [...before, ...after]))) return true;
  return !isNeutral(chunk) && t.try(withInputs(t.best.rec, [...before, NEUTRAL(to - from), ...after]));
}

/** One pass in stretches of `size` steps, from the start; a kept change is tried again at the same place. */
function stretchPass(t: Tester, size: number): boolean {
  let changed = false;
  let from = 0;
  while (from < t.best.rec.steps && !t.stoppedBy()) {
    if (tryStretch(t, from, Math.min(from + size, t.best.rec.steps))) {
      changed = true;
      trimTail(t);
    } else from += size;
  }
  return changed;
}

/**
 * The largest stretches first, by steps, whatever the runs are: half of the
 * recording, then quarters, down to MIN_STRETCH_STEPS. A replay costs as many
 * steps as the recording is long, so what goes early makes every later replay
 * cheaper, and a long run of one input can be shortened too.
 */
function stretchesBySize(t: Tester): void {
  let size = Math.ceil(t.best.rec.steps / 2);
  while (size >= MIN_STRETCH_STEPS && !t.stoppedBy()) {
    if (!stretchPass(t, size)) size = Math.floor(size / 2);
    else size = Math.min(size, Math.ceil(t.best.rec.steps / 2));
  }
}

/** Delta debugging over the run-length entries: halves first, then smaller stretches. */
function deltaDebug(t: Tester): void {
  let n = 2;
  while (t.best.rec.inputs.length >= 1 && !t.stoppedBy()) {
    const runs = t.best.rec.inputs.length;
    if (chunkPass(t, Math.max(1, Math.ceil(runs / n)))) {
      n = Math.max(n - 1, 2);
      continue;
    }
    if (n >= runs) return;
    n = Math.min(n * 2, runs);
  }
}

/** The final check: two replays, both giving the same finding. */
function confirm(t: Tester): Finding {
  const a = t.find(t.best.rec, { full: true });
  const b = t.find(t.best.rec, { full: true });
  if (!a || !b || !isDeepStrictEqual(a, b)) throw new Error("the shrunk recording does not replay to the same finding twice");
  return a;
}

/**
 * The shortest recording that still gives the same rule, the same kind of
 * thing and the same place. Cuts the recording right after the finding first
 * (one replay), then removes or simplifies stretches of input, the largest
 * first, then cuts the end again.
 *
 * With a CheckpointReplayer, each try starts from a saved game state just before
 * the first step it changes, so tries late in the recording are cheap.
 */
export function shrink(rec: Recording, want: Finding, play: ReplayFn | Replayer, limits: Partial<ShrinkLimits> = {}): ShrinkResult {
  const lim = { ...DEFAULT_SHRINK_LIMITS, ...limits };
  const t = new Tester(typeof play === "function" ? { play } : play, rec, want, lim);
  cutEnd(t);
  stretchesBySize(t);
  deltaDebug(t);
  cutEnd(t);
  const stoppedBy = t.stoppedBy() ?? "done";
  const finding = confirm(t);
  const out = t.best.rec;
  return { recording: out, finding, stepsBefore: rec.steps, stepsAfter: out.steps, runsBefore: rec.inputs.length, runsAfter: out.inputs.length, replays: t.replays, seconds: t.seconds, stoppedBy };
}
