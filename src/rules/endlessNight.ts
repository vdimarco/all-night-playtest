import type { Frame } from "../world/frame.ts";
import { LIMITS } from "./limits.ts";
import { type Finding, type Rule, round2 } from "./types.ts";

/**
 * The night must end within a limit while the player is trying to finish it.
 * A player that is not trying (random input) cannot break this rule.
 */
export function endlessNightRule(trying: boolean, limit: number = LIMITS.nightLimitSeconds): Rule {
  let reported = false;
  const finding = (frame: Frame): Finding => {
    const player = frame.bodies[0];
    return {
      rule: "endless-night",
      step: frame.step,
      time: round2(frame.time),
      seconds: round2(frame.time),
      who: player?.who ?? "player",
      position: { x: round2(player?.pos.x ?? 0), z: round2(player?.pos.z ?? 0) },
      detail: `night still in phase ${frame.phase} after ${limit} s`,
    };
  };
  return {
    name: "endless-night",
    check(frame: Frame): Finding[] {
      if (!trying || reported || frame.over || frame.time < limit) return [];
      reported = true;
      return [finding(frame)];
    },
    finish: () => [],
  };
}
