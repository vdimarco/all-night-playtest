import type { LoadedGame } from "../game/loader.ts";
import type { GameLike } from "../game/types.ts";
import type { InputRun, Recording } from "../record/recording.ts";
import type { Finding } from "../rules/types.ts";
import { replayFrom } from "../run/night.ts";
import type { ReplayHint, Replayer } from "./shrink.ts";
import { deepCopy } from "./snapshot.ts";

/** Steps between saved game states: ten seconds at 60 Hz. */
export const SAVE_EVERY_STEPS = 600;
/** A replay starts at least this far before the first changed step, so the rules see a few frames before it. */
export const START_MARGIN_STEPS = 60;

/** Steps from the start on which two input lists are the same. */
export function commonSteps(a: readonly InputRun[], b: readonly InputRun[]): number {
  let i = 0;
  let j = 0;
  let usedA = 0;
  let usedB = 0;
  let same = 0;
  while (i < a.length && j < b.length) {
    const ra = a[i]!;
    const rb = b[j]!;
    if (!ra.slice(1).every((v, k) => v === rb[k + 1])) return same;
    const n = Math.min(ra[0] - usedA, rb[0] - usedB);
    same += n;
    usedA += n;
    usedB += n;
    if (usedA === ra[0]) [i, usedA] = [i + 1, 0];
    if (usedB === rb[0]) [j, usedB] = [j + 1, 0];
  }
  return same;
}

/**
 * Replays for the shrinker that start from a saved game state where the
 * candidate still has the same inputs as the recording whose states are kept
 * (the best one so far). The game is copied from outside, not changed. The
 * rules start fresh at that state, which is why the shrinker's final check
 * replays from the night's start.
 */
export class CheckpointReplayer implements Replayer {
  /** Steps played and steps skipped thanks to a saved state, for the log. */
  stepsPlayed = 0;
  stepsSkipped = 0;
  private base: { rec: Recording; states: Map<number, GameLike> } | null = null;
  private last: { rec: Recording; states: Map<number, GameLike> } | null = null;
  private readonly g: LoadedGame;
  private readonly every: number;

  constructor(g: LoadedGame, every = SAVE_EVERY_STEPS) {
    this.g = g;
    this.every = every;
  }

  play = (rec: Recording, hint?: ReplayHint): readonly Finding[] => {
    const start = hint?.full || !this.base ? 0 : this.startFor(rec, this.base);
    const states = new Map<number, GameLike>();
    for (const [k, s] of this.base?.states ?? []) if (k <= start && start > 0) states.set(k, s);
    const game = start > 0 ? deepCopy(this.base!.states.get(start)!) : null;
    const save = (step: number, gm: GameLike) => {
      if (step > start || start === 0) states.set(step, deepCopy(gm));
    };
    const r = replayFrom(rec, this.g, game, { firstStep: start, every: this.every, onState: save });
    this.stepsPlayed += r.steps - start;
    this.stepsSkipped += start;
    this.last = { rec, states };
    if (!this.base) this.base = this.last;
    return r.findings;
  };

  /** The candidate became the best: keep its states. */
  keep(rec: Recording): void {
    if (this.last?.rec === rec) this.base = this.last;
  }

  /** The latest saved step at or before where the candidate first differs, less the margin. */
  private startFor(rec: Recording, base: { rec: Recording; states: Map<number, GameLike> }): number {
    const limit = commonSteps(base.rec.inputs, rec.inputs) - START_MARGIN_STEPS;
    let best = 0;
    for (const k of base.states.keys()) if (k <= limit && k > best) best = k;
    return best;
  }
}
