import type { LoadedGame } from "../game/loader.ts";
import { type Recording, withInputs } from "../record/recording.ts";
import type { Finding } from "../rules/types.ts";
import { replay } from "../run/night.ts";
import { DEFAULT_SHRINK_LIMITS, sameBug } from "../shrink/shrink.ts";
import type { Body } from "../world/frame.ts";
import { hashFrame } from "../world/hash.ts";
import { focusWho } from "./camera.ts";
import { tailSteps } from "./clipPlan.ts";

/** What the headless replay of one version measured. */
export interface Measured {
  steps: number;
  /** The bug's finding, or null when this version does not break the rule. */
  finding: Finding | null;
  /** State hash after each asked-for step. */
  hashes: Map<number, string>;
  /** The body the wanted finding is about, at the finding's step; for the film's camera and marks. */
  body: Body | null;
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
  const who = want ? focusWho(want.who) : "";
  let body: Body | null = null;
  const run = replay(rec, game, (frame) => {
    if (wanted.has(frame.step)) hashes.set(frame.step, hashFrame(frame).hash);
    if (want && frame.step === want.step) body = frame.bodies.find((b) => b.who === who) ?? null;
  });
  return { steps: run.steps, finding: pickFinding(run.findings, want), hashes, body };
}
