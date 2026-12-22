import type { Frame } from "../world/frame.ts";

export type RuleName = "inside-building" | "jump" | "overlap" | "stuck" | "endless-night" | "not-a-number";

export const RULE_NAMES: readonly RuleName[] = ["inside-building", "jump", "overlap", "stuck", "endless-night", "not-a-number"];

export interface Finding {
  rule: RuleName;
  /** First step the rule was broken. */
  step: number;
  /** Game time at that step, s. */
  time: number;
  /** How long it lasted, s. */
  seconds: number;
  who: string;
  position: { x: number; z: number };
  detail: string;
}

/**
 * A rule watches one run, frame by frame. It keeps only its own state and
 * never reads or changes the game. check() returns findings that closed this
 * step; finish() returns the ones still open when the run ends.
 */
export interface Rule {
  readonly name: RuleName;
  check(frame: Frame): Finding[];
  finish(frame: Frame): Finding[];
}

/** Two decimals: enough to find the place again, short in files. */
export const round2 = (n: number): number => Math.round(n * 100) / 100;
