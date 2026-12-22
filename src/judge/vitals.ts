import type { Rect } from "../game/types.ts";
import type { Body, Frame } from "../world/frame.ts";

/**
 * Signs that a night really played: the player got out, police and traffic
 * existed and moved, the city had its buildings, the world did not freeze.
 * Measured from frames only; nothing here reads or changes the game.
 */
export interface Vitals {
  steps: number;
  /** Times the player got out of a car. */
  exits: number;
  /** Farthest the person stood from the car they left, m. */
  exitMaxMetres: number;
  policeMax: number;
  policeMetres: number;
  /** Traffic cars summed over steps; divide by steps for the mean. */
  trafficSteps: number;
  trafficMetres: number;
  playerMetres: number;
  /** Steps where the clock did not move or no body moved at all. */
  frozenSteps: number;
  /** Buildings round the player on the first frame, and their total floor area, m². */
  buildings: number;
  buildingArea: number;
}

export const emptyVitals = (): Vitals => ({
  steps: 0, exits: 0, exitMaxMetres: 0, policeMax: 0, policeMetres: 0, trafficSteps: 0, trafficMetres: 0,
  playerMetres: 0, frozenSteps: 0, buildings: 0, buildingArea: 0,
});

const area = (r: Rect): number => (r.maxX - r.minX) * (r.maxZ - r.minZ);
const dist = (a: Body, b: Body): number => Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z);
const isPlayer = (b: Body): boolean => b.who === "person" || b.who === "player car";

/** Watches one night's frames. */
export class VitalsMeter {
  readonly v = emptyVitals();
  private last: Frame | null = null;

  observe(f: Frame): void {
    const prev = this.last;
    this.last = f;
    this.v.steps++;
    if (!prev) {
      this.v.buildings = f.buildings.length;
      this.v.buildingArea = f.buildings.reduce((s, r) => s + area(r), 0);
      return;
    }
    this.countBodies(f);
    this.moves(prev, f);
    this.exit(prev, f);
  }

  private countBodies(f: Frame): void {
    this.v.policeMax = Math.max(this.v.policeMax, f.bodies.filter((b) => b.police).length);
    this.v.trafficSteps += f.bodies.filter((b) => b.traffic).length;
  }

  private moves(prev: Frame, f: Frame): void {
    const before = new Map(prev.bodies.map((b) => [b.key, b]));
    let moved = false;
    for (const b of f.bodies) {
      const p = before.get(b.key);
      if (!p) continue;
      const d = dist(b, p);
      if (d > 0) moved = true;
      if (b.police) this.v.policeMetres += d;
      else if (b.traffic) this.v.trafficMetres += d;
      else if (isPlayer(b)) this.v.playerMetres += d;
    }
    if (!moved || f.time <= prev.time) this.v.frozenSteps++;
  }

  private exit(prev: Frame, f: Frame): void {
    const car = prev.bodies.find((b) => b.who === "player car");
    const person = f.bodies.find((b) => b.who === "person");
    if (!car || !person) return;
    this.v.exits++;
    this.v.exitMaxMetres = Math.max(this.v.exitMaxMetres, dist(car, person));
  }
}

/** Vitals of many nights added up; maxima stay maxima. */
export function addVitals(list: readonly Vitals[]): Vitals {
  const sum = emptyVitals();
  for (const v of list) {
    for (const k of Object.keys(sum) as (keyof Vitals)[]) {
      sum[k] = k === "exitMaxMetres" || k === "policeMax" ? Math.max(sum[k], v[k]) : sum[k] + v[k];
    }
  }
  return sum;
}
