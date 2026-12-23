import type { LoadedGame } from "../game/loader.ts";
import { type Recording, withInputs } from "../record/recording.ts";
import type { Finding } from "../rules/types.ts";
import { replay } from "../run/night.ts";
import { DEFAULT_SHRINK_LIMITS, sameBug } from "../shrink/shrink.ts";
import { hashFrame } from "../world/hash.ts";
import { tailSteps } from "./clipPlan.ts";

/** What the headless replay of one version measured. */
export interface Measured {
  steps: number;
  /** The bug's finding, or null when this version does not break the rule. */
  finding: Finding | null;
  /** State hash after each asked-for step. */
  hashes: Map<number, string>;
}

/** The saved presses, then two seconds of no presses, so the clip can go on past the bug. */
export function paddedRecording(rec: Recording): Recording {
  return withInputs(rec, [...rec.inputs, [tailSteps(rec.dt), 0, 0, 0, 0, 0]]);
}

/** The finding that is this bug: like `want` when given, else the first one. */
export function pickFinding(findings: readonly Finding[], want: Finding | null): Finding | null {
  if (!want) return findings[0] ?? null;
  return findings.find((f) => sameBug(want, f, DEFAULT_SHRINK_LIMITS.sameMetres)) ?? null;
}

/** Replay `rec` headless on one version, hashing the state after each step in `checks`. */
export function measure(rec: Recording, game: LoadedGame, want: Finding | null, checks: readonly number[] = []): Measured {
  const wanted = new Set(checks);
  const hashes = new Map<number, string>();
  const run = replay(rec, game, (frame) => {
    if (wanted.has(frame.step)) hashes.set(frame.step, hashFrame(frame).hash);
  });
  return { steps: run.steps, finding: pickFinding(run.findings, want), hashes };
}
