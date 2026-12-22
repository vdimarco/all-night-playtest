import type { Rect } from "../game/types.ts";
import type { Frame } from "../world/frame.ts";
import { Episodes } from "./episodes.ts";
import { LIMITS } from "./limits.ts";
import type { Finding, Rule } from "./types.ts";

const inside = (p: { x: number; z: number }, r: Rect): boolean => p.x > r.minX && p.x < r.maxX && p.z > r.minZ && p.z < r.maxZ;

/** No car or person with its centre inside a building for longer than a brief contact. */
export function insideBuildingRule(minSeconds: number = LIMITS.insideMinSeconds): Rule {
  const episodes = new Episodes("inside-building", minSeconds);
  return {
    name: "inside-building",
    check(frame: Frame): Finding[] {
      for (const b of frame.bodies) {
        const rect = frame.buildings.find((r) => inside(b.pos, r));
        if (!rect) continue;
        const detail = `${b.kind} centre inside building x ${rect.minX.toFixed(1)}..${rect.maxX.toFixed(1)}, z ${rect.minZ.toFixed(1)}..${rect.maxZ.toFixed(1)}`;
        episodes.see(frame, `${b.key}`, b.who, b.pos, detail);
      }
      return episodes.close(frame);
    },
    finish: (frame) => episodes.finish(frame),
  };
}
