import type { GameLike, GameModule } from "../game/types.ts";
import { FrameBuilder } from "../world/frame.ts";
import { hashFrame } from "../world/hash.ts";
import { parseSnapshot } from "./pageControl.ts";

/** No buildings or blocks: the hash does not use them. */
const NO_CITY = { buildings: [], blocks: [], blockSize: 0, roadWidth: 0 };

/** The state hash of a page snapshot, made the same way as the headless one. */
export function snapshotHash(mod: GameModule, text: string, step: number, dt: number): string {
  const state = parseSnapshot(text) as Omit<GameLike, "city">;
  const game = { ...state, city: NO_CITY } as unknown as GameLike;
  return hashFrame(new FrameBuilder(mod).build(game, step, dt)).hash;
}

export interface HashCheck {
  step: number;
  page: string;
  headless: string;
}

export const allMatch = (checks: readonly HashCheck[]): boolean => checks.length > 0 && checks.every((c) => c.page === c.headless);

/** The first check that differs, in words for the log. */
export function mismatchText(side: string, checks: readonly HashCheck[]): string | null {
  const bad = checks.find((c) => c.page !== c.headless);
  if (bad) return `${side}: the page's state hash differs from the headless replay at step ${bad.step} (${bad.page} vs ${bad.headless})`;
  return checks.length ? null : `${side}: no state hash was compared`;
}
