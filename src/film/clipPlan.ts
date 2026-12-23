/** Which steps a clip shows and how fast. */
export interface ClipPlan {
  /** First step drawn (the page has played this many steps before the first frame). */
  start: number;
  /** The step the bug begins. */
  bug: number;
  /** Last step drawn. */
  end: number;
  /** Steps from slowFrom to slowTo (inclusive) are shown `slowFactor` times each. */
  slowFrom: number;
  slowTo: number;
  slowFactor: number;
  /** Steps where the page's state hash is compared with the headless replay. */
  checks: number[];
}

export const CLIP_TIMING = { leadSeconds: 3, tailSeconds: 2, slowBeforeSeconds: 0.5, slowAfterSeconds: 1, slowFactor: 4 } as const;

/** How many neutral steps are added after the saved presses, so the clip can go on past the bug. */
export const tailSteps = (dt: number): number => Math.round(CLIP_TIMING.tailSeconds / dt);

/** The clip round a bug at step `bug`, in a run of `steps` steps. */
export function clipPlan(bug: number, steps: number, dt: number): ClipPlan {
  const n = (sec: number) => Math.round(sec / dt);
  const start = Math.max(1, bug - n(CLIP_TIMING.leadSeconds));
  const end = Math.max(start, Math.min(steps, bug + n(CLIP_TIMING.tailSeconds)));
  const slowFrom = Math.max(start, bug - n(CLIP_TIMING.slowBeforeSeconds));
  const slowTo = Math.min(end, bug + n(CLIP_TIMING.slowAfterSeconds));
  return { start, bug, end, slowFrom, slowTo, slowFactor: CLIP_TIMING.slowFactor, checks: checkSteps(start, bug, end) };
}

/** Two steps on the way to the clip, its first step, the bug, and its last step. */
function checkSteps(start: number, bug: number, end: number): number[] {
  const all = [Math.floor(start / 3), Math.floor((2 * start) / 3), start, Math.min(bug, end), end];
  return [...new Set(all.filter((s) => s >= 1))].sort((a, b) => a - b);
}

/** How many film frames show this step. */
export const repeatsOf = (p: ClipPlan, step: number): number => (step >= p.slowFrom && step <= p.slowTo ? p.slowFactor : 1);

/** Film frames in the whole clip. */
export function frameCount(p: ClipPlan): number {
  let n = 0;
  for (let s = p.start; s <= p.end; s++) n += repeatsOf(p, s);
  return n;
}

/** Seconds into the clip (at `fps`) where the slow part begins and ends. */
export function slowSpan(p: ClipPlan, fps: number): { from: number; to: number } {
  const before = p.slowFrom - p.start;
  return { from: before / fps, to: (before + (p.slowTo - p.slowFrom + 1) * p.slowFactor) / fps };
}
