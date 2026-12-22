import type { Vec2 } from "../game/types.ts";
import type { Body, Frame } from "../world/frame.ts";
import { Episodes } from "./episodes.ts";
import { LIMITS } from "./limits.ts";
import type { Finding, Rule } from "./types.ts";

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

function core(b: Body): [Vec2, Vec2] {
  const fx = Math.cos(b.heading) * b.half;
  const fz = Math.sin(b.heading) * b.half;
  return [
    { x: b.pos.x - fx, z: b.pos.z - fz },
    { x: b.pos.x + fx, z: b.pos.z + fz },
  ];
}

const EPS = 1e-12;

/** Closest-point parameters on two segments (Ericson, Real-Time Collision Detection 5.1.9). */
function segmentParams(a: number, b: number, c: number, e: number, f: number): [number, number] {
  if (a <= EPS && e <= EPS) return [0, 0];
  if (a <= EPS) return [0, clamp01(f / e)];
  if (e <= EPS) return [clamp01(-c / a), 0];
  const den = a * e - b * b;
  const s = den > EPS ? clamp01((b * f - c * e) / den) : 0;
  const t = (b * s + f) / e;
  if (t < 0) return [clamp01(-c / a), 0];
  if (t > 1) return [clamp01((b - c) / a), 1];
  return [s, t];
}

/** Shortest distance between segments p1-q1 and p2-q2. */
export function segmentDistance(p1: Vec2, q1: Vec2, p2: Vec2, q2: Vec2): number {
  const d1 = { x: q1.x - p1.x, z: q1.z - p1.z };
  const d2 = { x: q2.x - p2.x, z: q2.z - p2.z };
  const r = { x: p1.x - p2.x, z: p1.z - p2.z };
  const a = d1.x * d1.x + d1.z * d1.z;
  const e = d2.x * d2.x + d2.z * d2.z;
  const f = d2.x * r.x + d2.z * r.z;
  const c = d1.x * r.x + d1.z * r.z;
  const b = d1.x * d2.x + d1.z * d2.z;
  const [s, t] = segmentParams(a, b, c, e, f);
  const dx = p1.x + d1.x * s - (p2.x + d2.x * t);
  const dz = p1.z + d1.z * s - (p2.z + d2.z * t);
  return Math.hypot(dx, dz);
}

/** How deep two capsules overlap, m; 0 or less when apart. */
export function overlapDepth(a: Body, b: Body): number {
  const [p1, q1] = core(a);
  const [p2, q2] = core(b);
  return a.radius + b.radius - segmentDistance(p1, q1, p2, q2);
}

/** No two cars deeply overlapping for a while. People are not cars and are left out. */
export function overlapRule(depth: number = LIMITS.overlapDepthMetres, minSeconds: number = LIMITS.overlapMinSeconds): Rule {
  const episodes = new Episodes("overlap", minSeconds);
  return {
    name: "overlap",
    check(frame: Frame): Finding[] {
      const cars = frame.bodies.filter((b) => b.kind === "car");
      for (let i = 0; i < cars.length; i++) {
        for (let j = i + 1; j < cars.length; j++) {
          const a = cars[i]!;
          const b = cars[j]!;
          const reach = a.radius + b.radius + a.half + b.half;
          if (Math.abs(a.pos.x - b.pos.x) > reach || Math.abs(a.pos.z - b.pos.z) > reach) continue;
          const d = overlapDepth(a, b);
          if (d < depth) continue;
          episodes.see(frame, `${a.key}:${b.key}`, `${a.who} + ${b.who}`, a.pos, `capsules overlap ${d.toFixed(2)} m deep at first`);
        }
      }
      return episodes.close(frame);
    },
    finish: (frame) => episodes.finish(frame),
  };
}
