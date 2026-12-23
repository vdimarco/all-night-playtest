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
  /** The step shown `holdFrames` times instead (the frame right after a jump), or -1 for none. */
  holdStep: number;
  holdFrames: number;
  /** Steps from markFrom to markTo (inclusive) mark the thing that broke the rule. */
  markFrom: number;
  markTo: number;
  /** Steps where the page's state hash is compared with the headless replay. */
  checks: number[];
}

export const CLIP_TIMING = {
  leadSeconds: 3,
  tailSeconds: 2,
  slowBeforeSeconds: 0.5,
  slowAfterSeconds: 1,
  slowFactor: 4,
  /** A jump lasts one step, so it is slowed more and the frame after it is held. */
  jumpSlowFactor: 8,
  jumpHoldSeconds: 0.5,
  /** The mark goes on this long before the bug and stays to the end of the slow part. */
  markBeforeSeconds: 1,
} as const;

/** Film frames per second; the clip shows one step per frame outside the slow part. */
const CLIP_FPS = 60;

/** How many neutral steps are added after the saved presses, so the clip can go on past the bug. */
export const tailSteps = (dt: number): number => Math.round(CLIP_TIMING.tailSeconds / dt);

/** The clip round a bug at step `bug`, in a run of `steps` steps; a jump is slowed more and held. */
export function clipPlan(bug: number, steps: number, dt: number, jump = false): ClipPlan {
  const n = (sec: number) => Math.round(sec / dt);
  const start = Math.max(1, bug - n(CLIP_TIMING.leadSeconds));
  const end = Math.max(start, Math.min(steps, bug + n(CLIP_TIMING.tailSeconds)));
  const slowFrom = Math.max(start, bug - n(CLIP_TIMING.slowBeforeSeconds));
  const slowTo = Math.min(end, bug + n(CLIP_TIMING.slowAfterSeconds));
  const hold = jump && bug >= start && bug <= end;
  return {
    start, bug, end, slowFrom, slowTo,
    slowFactor: jump ? CLIP_TIMING.jumpSlowFactor : CLIP_TIMING.slowFactor,
    holdStep: hold ? bug : -1,
    holdFrames: hold ? Math.round(CLIP_TIMING.jumpHoldSeconds * CLIP_FPS) : 0,
    markFrom: Math.max(start, bug - n(CLIP_TIMING.markBeforeSeconds)),
    markTo: Math.max(slowTo, Math.min(end, bug)),
    checks: checkSteps(start, bug, end),
  };
}

/** Two steps on the way to the clip, its first step, the bug, and its last step. */
function checkSteps(start: number, bug: number, end: number): number[] {
  const all = [Math.floor(start / 3), Math.floor((2 * start) / 3), start, Math.min(bug, end), end];
  return [...new Set(all.filter((s) => s >= 1))].sort((a, b) => a - b);
}

/** How many film frames show this step. */
export function repeatsOf(p: ClipPlan, step: number): number {
  if (step === p.holdStep) return Math.max(p.holdFrames, p.slowFactor);
  return step >= p.slowFrom && step <= p.slowTo ? p.slowFactor : 1;
}

/** Film frames for the steps from `from` to `to`, inclusive. */
function framesOf(p: ClipPlan, from: number, to: number): number {
  let n = 0;
  for (let s = from; s <= to; s++) n += repeatsOf(p, s);
  return n;
}

/** Film frames in the whole clip. */
export const frameCount = (p: ClipPlan): number => framesOf(p, p.start, p.end);

/** Seconds into the clip (at `fps`) where the slow part begins and ends. */
export function slowSpan(p: ClipPlan, fps: number): { from: number; to: number } {
  const before = framesOf(p, p.start, p.slowFrom - 1);
  return { from: before / fps, to: (before + framesOf(p, p.slowFrom, p.slowTo)) / fps };
}
