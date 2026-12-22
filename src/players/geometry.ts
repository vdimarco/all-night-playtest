import type { Rect, Vec2 } from "../game/types.ts";

export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.z - b.z);
export const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

export function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export const angleTo = (from: Vec2, to: Vec2): number => Math.atan2(to.z - from.z, to.x - from.x);

export const closestOnRect = (p: Vec2, r: Rect): Vec2 => ({ x: clamp(p.x, r.minX, r.maxX), z: clamp(p.z, r.minZ, r.maxZ) });

export const insideRect = (p: Vec2, r: Rect): boolean => p.x > r.minX && p.x < r.maxX && p.z > r.minZ && p.z < r.maxZ;

export const rectCentre = (r: Rect): Vec2 => ({ x: (r.minX + r.maxX) / 2, z: (r.minZ + r.maxZ) / 2 });

/** The rect nearest to p, with the distance to its edge, or null when none is within range. */
export function nearestRect(p: Vec2, rects: Iterable<Rect>, range: number): { rect: Rect; d: number } | null {
  let best: { rect: Rect; d: number } | null = null;
  for (const rect of rects) {
    const d = dist(p, closestOnRect(p, rect));
    if (d <= range && (!best || d < best.d)) best = { rect, d };
  }
  return best;
}

/** Steering toward an absolute heading, as the game's -1..1 steer value. */
export const steerToward = (heading: number, want: number, gain = 2.2): number => clamp(wrapAngle(want - heading) * gain, -1, 1);
