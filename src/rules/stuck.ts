import type { Body, Frame } from "../world/frame.ts";
import { Episodes } from "./episodes.ts";
import { LIMITS } from "./limits.ts";
import type { Finding, Rule } from "./types.ts";

const MOVING_MODES = new Set(["respond", "pursue", "search", "leave"]);

/** A police car that should be driving somewhere: in a moving mode and not yet near its goal. */
function policeShouldMove(b: Body, nearGoal: number): boolean {
  const p = b.police;
  if (!p || !MOVING_MODES.has(p.mode) || !p.goal) return false;
  return Math.hypot(p.goal.x - b.pos.x, p.goal.z - b.pos.z) > nearGoal;
}

/** A traffic car with nothing in front of it and not coasting after a knock. */
const trafficShouldMove = (b: Body): boolean => !!b.traffic && !b.traffic.braking && b.traffic.stunned <= 0;

/** No police or traffic car standing still for long when it should be moving. */
export function stuckRule(
  minSeconds: number = LIMITS.stuckMinSeconds,
  stillSpeed: number = LIMITS.stuckSpeed,
  nearGoal: number = LIMITS.policeGoalNearMetres,
): Rule {
  const episodes = new Episodes("stuck", minSeconds);
  return {
    name: "stuck",
    check(frame: Frame): Finding[] {
      for (const b of frame.bodies) {
        if (Math.hypot(b.vel.x, b.vel.z) >= stillSpeed) continue;
        if (b.police && policeShouldMove(b, nearGoal)) {
          episodes.see(frame, `${b.key}`, b.who, b.pos, `police in ${b.police.mode} mode not moving, goal far away`);
        } else if (trafficShouldMove(b)) {
          episodes.see(frame, `${b.key}`, b.who, b.pos, "traffic not moving with nothing in front");
        }
      }
      return episodes.close(frame);
    },
    finish: (frame) => episodes.finish(frame),
  };
}
