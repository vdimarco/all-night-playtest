import type { Body, Frame } from "../world/frame.ts";
import { type Finding, type Rule, round2 } from "./types.ts";

function bodyValues(b: Body): Array<[string, number]> {
  return [
    ["pos.x", b.pos.x],
    ["pos.z", b.pos.z],
    ["vel.x", b.vel.x],
    ["vel.z", b.vel.z],
    ["heading", b.heading],
    ["damage", b.damage],
  ];
}

const safe = (n: number): number => (Number.isFinite(n) ? round2(n) : 0);

/** No non-finite value in a car, a person, heat, budget or a timer. Each value is reported once. */
export function notANumberRule(): Rule {
  const seen = new Set<string>();
  const report = (frame: Frame, key: string, who: string, field: string, value: number, pos: { x: number; z: number }): Finding[] => {
    if (Number.isFinite(value) || seen.has(key)) return [];
    seen.add(key);
    const position = { x: safe(pos.x), z: safe(pos.z) };
    return [{ rule: "not-a-number", step: frame.step, time: safe(frame.time), seconds: round2(frame.dt), who, position, detail: `${field} is ${value}` }];
  };
  return {
    name: "not-a-number",
    check(frame: Frame): Finding[] {
      const out: Finding[] = [];
      const playerPos = frame.bodies[0]?.pos ?? { x: 0, z: 0 };
      for (const b of frame.bodies) {
        for (const [field, v] of bodyValues(b)) out.push(...report(frame, `${b.key}:${field}`, b.who, field, v, b.pos));
      }
      const game: Array<[string, number]> = [["heat", frame.heat], ["budget", frame.budget], ...Object.entries(frame.timers)];
      for (const [field, v] of game) out.push(...report(frame, `game:${field}`, "game", field, v, playerPos));
      return out;
    },
    finish: () => [],
  };
}
