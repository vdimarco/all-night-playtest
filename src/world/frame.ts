import type { CarState, GameLike, GameModule, Rect, Vec2 } from "../game/types.ts";

export interface Body {
  /** Stable for one CarState object: a recycled traffic car or a new person gets a new key. */
  key: number;
  /** "player car", "person", "parked 2", "police 3", "traffic 7". */
  who: string;
  kind: "car" | "person";
  pos: Vec2;
  vel: Vec2;
  heading: number;
  damage: number;
  /** Capsule size: radius round a core line `half` either side of the centre. */
  radius: number;
  half: number;
  police?: { id: number; mode: string; goal: Vec2 | null };
  traffic?: { braking: boolean; stunned: number };
}

/** The fixed layout around the bodies: what kind of spot a position is. */
export interface MapView {
  alleys: readonly Rect[];
  roadblocks: readonly Rect[];
  blockSize: number;
  roadWidth: number;
}

/** The state of one step, copied out of the game so the rules never touch it. */
export interface Frame {
  step: number;
  time: number;
  dt: number;
  phase: string;
  over: boolean;
  bodies: Body[];
  buildings: readonly Rect[];
  map: MapView;
  heat: number;
  budget: number;
  timers: Record<string, number>;
}

const copy = (v: Vec2): Vec2 => ({ x: v.x, z: v.z });

/** Turns game state into frames. Keeps object keys across steps, and nothing else. */
export class FrameBuilder {
  private readonly keys = new WeakMap<CarState, number>();
  private nextKey = 1;
  private readonly mod: GameModule;

  constructor(mod: GameModule) {
    this.mod = mod;
  }

  private keyOf(c: CarState): number {
    let k = this.keys.get(c);
    if (k === undefined) {
      k = this.nextKey++;
      this.keys.set(c, k);
    }
    return k;
  }

  private body(c: CarState, who: string, person = false): Body {
    const spec = this.mod.PLAYER_CAR;
    return {
      key: this.keyOf(c),
      who,
      kind: person ? "person" : "car",
      pos: copy(c.pos),
      vel: copy(c.vel),
      heading: c.heading,
      damage: c.damage,
      radius: person ? this.mod.PERSON_RADIUS : spec.radius,
      half: person ? 0 : spec.half,
    };
  }

  build(g: GameLike, step: number, dt: number): Frame {
    const bodies: Body[] = [this.body(g.player, g.onFoot ? "person" : "player car", g.onFoot)];
    for (const p of g.parked) bodies.push(this.body(p.car, `parked ${p.id}`));
    for (const u of g.units) {
      const b = this.body(u.car, `police ${u.id}`);
      b.police = { id: u.id, mode: u.mode, goal: u.driver.goal ? copy(u.driver.goal) : null };
      bodies.push(b);
    }
    for (const t of g.traffic.cars) {
      const b = this.body(t.car, `traffic ${t.id}`);
      b.traffic = { braking: t.braking, stunned: t.stunned };
      bodies.push(b);
    }
    return {
      step,
      time: g.time,
      dt,
      phase: g.phase,
      over: g.over,
      bodies,
      buildings: g.city.buildings.map((b) => b.rect),
      map: {
        alleys: g.city.blocks.flatMap((b) => (b.alley ? [b.alley] : [])),
        roadblocks: g.roadblocks.map((r) => r.rect),
        blockSize: g.city.blockSize,
        roadWidth: g.city.roadWidth,
      },
      heat: g.heat,
      budget: g.budget,
      timers: { time: g.time, robTimer: g.robTimer, bustTimer: g.bustTimer, unseenFor: g.unseenFor, spottedFor: g.spottedFor, witnessFor: g.witnessFor },
    };
  }
}
