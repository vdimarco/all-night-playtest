import type { Rect, Vec2 } from "../game/types.ts";

/**
 * Where the film's still camera stands for a bug of a car that is not the
 * player's. The page's own camera follows the player, so a traffic or police car
 * is off screen; this camera stands behind and above that car instead, looking
 * at the spot of the bug, and does not move, so a jump is seen against the street.
 */

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

export interface CameraPose {
  position: Point3;
  target: Point3;
  /** Which way is up on screen: the sky, or the car's front when the camera is straight above. */
  up: Point3;
  /** Vertical field of view, degrees. */
  fov: number;
  /** Degrees above the ground the camera looks down from; 90 is straight above. */
  elevation: number;
}

export interface Tower {
  rect: Rect;
  height: number;
}

export const CAMERA = {
  /** About 18 m up and 22 m back. */
  up: 18,
  back: 22,
  fov: 55,
  /** How much higher the camera goes each time a building stands in the way, degrees. */
  raiseDegrees: 5,
  /** Height of the points the camera must see: a car's middle, m. */
  seeHeight: 0.7,
} as const;

/** Whether the straight line from `a` to `b` passes through the building (its rect from the ground to its height). */
export function lineHitsTower(a: Point3, b: Point3, t: Tower): boolean {
  let lo = 0;
  let hi = 1;
  const axes: Array<[number, number, number, number]> = [
    [a.x, b.x - a.x, t.rect.minX, t.rect.maxX],
    [a.y, b.y - a.y, 0, t.height],
    [a.z, b.z - a.z, t.rect.minZ, t.rect.maxZ],
  ];
  for (const [from, d, min, max] of axes) {
    if (d === 0) {
      if (from < min || from > max) return false;
      continue;
    }
    const t1 = (min - from) / d;
    const t2 = (max - from) / d;
    lo = Math.max(lo, Math.min(t1, t2));
    hi = Math.min(hi, Math.max(t1, t2));
    if (lo > hi) return false;
  }
  return true;
}

/** The camera `elevation` degrees above the ground, the usual distance from the spot, behind a car facing `heading`. */
function poseAt(spot: Vec2, heading: number, elevation: number): CameraPose {
  const distance = Math.hypot(CAMERA.up, CAMERA.back);
  const rad = (elevation * Math.PI) / 180;
  const fx = Math.cos(heading);
  const fz = Math.sin(heading);
  const above = elevation >= 90;
  const back = above ? 0 : distance * Math.cos(rad);
  return {
    position: { x: spot.x - fx * back, y: above ? distance : distance * Math.sin(rad), z: spot.z - fz * back },
    target: { x: spot.x, y: 0, z: spot.z },
    up: above ? { x: fx, y: 0, z: fz } : { x: 0, y: 1, z: 0 },
    fov: CAMERA.fov,
    elevation,
  };
}

/** Whether any building stands between the camera and any of the points it must see. */
function blocked(pose: CameraPose, see: readonly Vec2[], buildings: readonly Tower[]): boolean {
  return see.some((p) => {
    const q = { x: p.x, y: CAMERA.seeHeight, z: p.z };
    return buildings.some((b) => lineHitsTower(pose.position, q, b));
  });
}

/**
 * Behind and above a car facing `heading`, about 18 m up and 22 m back, looking
 * at `spot`. When a building stands between the camera and the spot (or any of
 * `see`), the camera goes higher on the same side, up to straight above.
 */
export function bugCamera(spot: Vec2, heading: number, buildings: readonly Tower[], see: readonly Vec2[] = []): CameraPose {
  const points = [spot, ...see];
  const first = (Math.atan2(CAMERA.up, CAMERA.back) * 180) / Math.PI;
  for (let e = first; e < 90; e += CAMERA.raiseDegrees) {
    const pose = poseAt(spot, heading, e);
    if (!blocked(pose, points, buildings)) return pose;
  }
  return poseAt(spot, heading, 90);
}

/** How the page finds the thing that broke the rule: the player, or a car by its kind and id. */
export interface ThingRef {
  kind: "player" | "traffic" | "police" | "parked";
  id: number;
}

const isPlayer = (who: string): boolean => who === "player car" || who === "person";

/** The one body a finding is about: for two cars ("a + b") the first that is not the player. */
export function focusWho(who: string): string {
  const parts = who.split(" + ");
  return parts.find((p) => !isPlayer(p)) ?? parts[0] ?? who;
}

/** "traffic 1" -> traffic car 1; "player car" and "person" -> the player. For two cars ("a + b") the first that is not the player. */
export function thingOf(who: string): ThingRef {
  const [kind, number, ...rest] = focusWho(who).split(" ");
  const id = Number(number);
  const isCar = kind === "traffic" || kind === "police" || kind === "parked";
  if (isCar && rest.length === 0 && Number.isInteger(id)) return { kind, id };
  return { kind: "player", id: 0 };
}
