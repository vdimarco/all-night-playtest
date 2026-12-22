import type { Body, Frame } from "../world/frame.ts";
import { LIMITS } from "./limits.ts";
import { type Finding, type Rule, round2 } from "./types.ts";

const speedOf = (b: Body): number => Math.hypot(b.vel.x, b.vel.z);

/**
 * No body moves further in one step than its speed allows. Bodies are matched
 * by object key, so a recycled traffic car or a person who just got out is a
 * new body, not a jump.
 */
export function jumpRule(slack: number = LIMITS.jumpSlackMetres): Rule {
  let last = new Map<number, Body>();
  return {
    name: "jump",
    check(frame: Frame): Finding[] {
      const out: Finding[] = [];
      const now = new Map<number, Body>();
      for (const b of frame.bodies) {
        now.set(b.key, b);
        const prev = last.get(b.key);
        if (!prev) continue;
        const moved = Math.hypot(b.pos.x - prev.pos.x, b.pos.z - prev.pos.z);
        const allowed = Math.max(speedOf(prev), speedOf(b)) * frame.dt + slack;
        if (moved <= allowed) continue;
        out.push({
          rule: "jump",
          step: frame.step,
          time: round2(frame.time),
          seconds: round2(frame.dt),
          who: b.who,
          position: { x: round2(prev.pos.x), z: round2(prev.pos.z) },
          detail: `moved ${moved.toFixed(2)} m in one step, speed allows ${allowed.toFixed(2)} m`,
        });
      }
      last = now;
      return out;
    },
    finish: () => [],
  };
}
