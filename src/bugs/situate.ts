import type { LoadedGame } from "../game/loader.ts";
import { type Recording, truncate } from "../record/recording.ts";
import type { Finding } from "../rules/types.ts";
import { replay } from "../run/night.ts";
import type { Frame } from "../world/frame.ts";
import { CHANGE_WINDOW_STEPS, type Situation, situationOf } from "./situation.ts";

/** Keeps the last few frames, enough to look back over every situation window. */
class FrameRing {
  private readonly frames: Frame[] = [];
  private readonly size: number;

  constructor(size: number) {
    this.size = size;
  }

  push(f: Frame): void {
    this.frames.push(f);
    if (this.frames.length > this.size) this.frames.shift();
  }

  get all(): readonly Frame[] {
    return this.frames;
  }
}

/**
 * The situation of each finding, in the same order. Replays the recording up to
 * the last finding's first step, looking back from each finding's first step.
 */
export function situate(rec: Recording, game: LoadedGame, findings: readonly Finding[]): Situation[] {
  if (!findings.length) return [];
  const out: Situation[] = new Array(findings.length);
  const byStep = new Map<number, number[]>();
  findings.forEach((f, k) => byStep.set(f.step, [...(byStep.get(f.step) ?? []), k]));
  const ring = new FrameRing(CHANGE_WINDOW_STEPS + 1);
  const last = Math.max(...findings.map((f) => f.step));
  replay(truncate(rec, last), game, (frame) => {
    ring.push(frame);
    for (const k of byStep.get(frame.step) ?? []) out[k] = situationOf(findings[k]!, ring.all);
  });
  findings.forEach((f, k) => {
    if (!out[k]) throw new Error(`no frame at step ${f.step} for ${f.rule} finding`);
  });
  return out;
}
