import type { CarState, DriverLike, GameLike, GameModule, PlayerInput, Rect, Vec2 } from "../game/types.ts";
import { angleTo, closestOnRect, dist, nearestRect, rectCentre, steerToward, wrapAngle } from "./geometry.ts";
import { Rng } from "./rng.ts";
import type { Style, StyleSettings } from "./settings.ts";

type Mode =
  | { kind: "drive" }
  | { kind: "stop"; until: number }
  | { kind: "wall"; rect: Rect; until: number }
  | { kind: "tapped" }
  | { kind: "walk"; target: Vec2 | null; until: number }
  | { kind: "board"; until: number };

const IDLE: PlayerInput = { throttle: 0, steer: 0, handbrake: false, swap: false, exit: false };

/** Speed along the car's nose, m/s. */
const forward = (c: CarState): number => c.vel.x * Math.cos(c.heading) + c.vel.z * Math.sin(c.heading);
const speed = (c: CarState): number => Math.hypot(c.vel.x, c.vel.z);
/** Throttle that holds a forward speed. */
const holdSpeed = (c: CarState, want: number): number => (forward(c) < want ? 0.6 : -0.5);

/**
 * One AI player. It reads the game, never changes it, and picks the next
 * input. All its chance comes from its own seeded Rng.
 */
export class Player {
  private readonly game: GameModule;
  private readonly rng: Rng;
  private readonly s: StyleSettings;
  private readonly driver: DriverLike;
  private mode: Mode = { kind: "drive" };
  private holdLeft = 0;
  private aimed = true;
  private u1 = 0;
  private u2 = 0;
  private handbrakeLeft = 0;
  private wander: { pos: Vec2; until: number } | null = null;

  constructor(game: GameModule, style: Style, rng: Rng) {
    this.game = game;
    this.rng = rng;
    this.s = style.settings;
    this.driver = new game.Driver();
    this.driver.cruise = this.s.cruise;
  }

  decide(g: GameLike, dt: number): PlayerInput {
    this.updateNoise(dt);
    this.syncMode(g);
    return g.onFoot ? this.onFoot(g, dt) : this.inCar(g, dt);
  }

  // ---- shared -----------------------------------------------------------

  private updateNoise(dt: number) {
    this.holdLeft -= dt;
    if (this.holdLeft > 0) return;
    this.holdLeft = this.s.noiseHold;
    this.aimed = this.rng.chance(this.s.aim);
    this.u1 = this.rng.range(-1, 1);
    this.u2 = this.rng.range(-1, 1);
  }

  /** Keep the mode in step with the body the player has: a car or a person. */
  private syncMode(g: GameLike) {
    const footMode = this.mode.kind === "walk" || this.mode.kind === "board";
    if (this.mode.kind === "tapped") {
      this.mode = g.onFoot ? this.newWalk(g) : { kind: "drive" };
    } else if (g.onFoot && !footMode) {
      this.mode = this.newWalk(g);
    } else if (!g.onFoot && footMode) {
      this.mode = { kind: "drive" };
    }
  }

  private tapExit(): PlayerInput {
    this.mode = { kind: "tapped" };
    return { ...IDLE, exit: true };
  }

  // ---- in a car ------------------------------------------------------------

  private inCar(g: GameLike, dt: number): PlayerInput {
    if (this.mode.kind === "wall") return this.wallExit(g, this.mode);
    if (this.mode.kind === "stop") return this.stopExit(g, this.mode);
    if (g.phase !== "robbing" && this.rng.chance(this.s.exitRate * dt)) this.startExit(g);
    return this.drive(g, dt);
  }

  private startExit(g: GameLike) {
    if (this.rng.chance(this.s.wallExitShare)) {
      const near = nearestRect(g.player.pos, g.city.buildings.map((b) => b.rect), 30);
      if (near) {
        this.mode = { kind: "wall", rect: near.rect, until: g.time + 10 };
        return;
      }
    }
    this.mode = { kind: "stop", until: g.time + 5 };
  }

  private stopExit(g: GameLike, mode: { until: number }): PlayerInput {
    const c = g.player;
    if (speed(c) < 3 || g.time > mode.until) return this.tapExit();
    return { ...IDLE, throttle: forward(c) > 0 ? -1 : 1 };
  }

  /**
   * Bring the driver's side (left of the nose) against a wall, then get out:
   * the person steps out toward the wall.
   */
  private wallExit(g: GameLike, mode: { rect: Rect; until: number }): PlayerInput {
    const c = g.player;
    const q = closestOnRect(c.pos, mode.rect);
    const d = dist(c.pos, q);
    if (d < 1e-6) return this.tapExit();
    const n = { x: (c.pos.x - q.x) / d, z: (c.pos.z - q.z) / d };
    const along = Math.atan2(-n.x, n.z); // heading whose left side faces the wall
    const aligned = Math.abs(wrapAngle(along - c.heading)) < 0.5;
    if ((d < 1.6 && aligned) || g.time > mode.until) {
      if (speed(c) < this.game.EXIT_SPEED - 1) return this.tapExit();
      return { ...IDLE, throttle: -1 };
    }
    if (d > 3.5) {
      const aim = { x: q.x + n.x * 1.5, z: q.z + n.z * 1.5 };
      return { ...IDLE, throttle: holdSpeed(c, 5), steer: steerToward(c.heading, angleTo(c.pos, aim)) };
    }
    // Close: turn along the wall and lean into it.
    return { ...IDLE, throttle: holdSpeed(c, 3), steer: steerToward(c.heading, along) - 0.25 * (d - 1.05) };
  }

  private drive(g: GameLike, dt: number): PlayerInput {
    const swap = this.rng.chance(this.s.swapRate * dt);
    if (this.rng.chance(this.s.handbrakeRate * dt)) this.handbrakeLeft = 0.3;
    this.handbrakeLeft -= dt;
    const handbrake = this.handbrakeLeft > 0;
    if (!this.aimed) return { throttle: 0.2 + 0.8 * this.u1, steer: this.u2, handbrake, swap, exit: false };
    const closed = new Set(g.roadblocks.map((r) => `${r.node.i},${r.node.j}`));
    this.driver.setGoalIfFar(this.goal(g), 2);
    const aim = this.driver.update(g.player, g.city, dt, 20, closed);
    return {
      throttle: aim.throttle + this.u1 * this.s.throttleNoise,
      steer: aim.steer + this.u2 * this.s.steerNoise,
      handbrake: aim.handbrake || handbrake,
      swap,
      exit: false,
    };
  }

  /** The job, then a safehouse once the heat is gone; while there is heat, wander away. */
  private goal(g: GameLike): Vec2 {
    if (g.phase !== "escape" && g.job) return g.job.pos;
    if (g.heat <= 0) return this.nearest(g.player.pos, g.city.safehouses) ?? g.city.spawn;
    if (!this.wander || g.time > this.wander.until || dist(g.player.pos, this.wander.pos) < 15) {
      this.wander = { pos: this.awayFromPolice(g), until: g.time + 25 };
    }
    return this.wander.pos;
  }

  /** Of four random road nodes, the one furthest from the nearest police car. */
  private awayFromPolice(g: GameLike): Vec2 {
    const police = g.units.map((u) => u.car.pos);
    let best = this.randomNode(g);
    let bestD = -1;
    for (let k = 0; k < 4; k++) {
      const p = k === 0 ? best : this.randomNode(g);
      const near = this.nearest(p, police);
      const d = near ? dist(p, near) : Infinity;
      if (d > bestD) {
        best = p;
        bestD = d;
      }
    }
    return best;
  }

  private randomNode(g: GameLike): Vec2 {
    const { city } = g;
    const step = city.blockSize + city.roadWidth;
    const i = city.i0 + this.rng.int(0, city.n);
    const j = city.j0 + this.rng.int(0, city.n);
    return { x: i * step + city.roadWidth / 2, z: j * step + city.roadWidth / 2 };
  }

  private nearest(p: Vec2, points: readonly Vec2[]): Vec2 | null {
    let best: Vec2 | null = null;
    for (const q of points) if (!best || dist(p, q) < dist(p, best)) best = q;
    return best;
  }

  // ---- on foot ---------------------------------------------------------------

  private onFoot(g: GameLike, dt: number): PlayerInput {
    if (this.mode.kind === "walk") return this.walk(g, this.mode);
    if (this.mode.kind === "board") return this.board(g, this.mode);
    this.mode = this.newWalk(g);
    return this.onFoot(g, dt);
  }

  private newWalk(g: GameLike, seconds?: number): Mode {
    const until = g.time + (seconds ?? this.rng.range(this.s.walkMin, this.s.walkMax));
    if (this.rng.chance(this.s.standShare)) return { kind: "walk", target: null, until };
    const r = this.rng.next();
    let target: Vec2 | null = null;
    if (r < this.s.walkToWallShare) target = this.wallTarget(g);
    else if (r < this.s.walkToWallShare + this.s.walkToAlleyShare) target = this.alleyTarget(g);
    return { kind: "walk", target: target ?? this.randomNear(g.player.pos), until };
  }

  /** A point just inside the nearest building, so the person walks into its wall. */
  private wallTarget(g: GameLike): Vec2 | null {
    const p = g.player.pos;
    const near = nearestRect(p, g.city.buildings.map((b) => b.rect), 40);
    if (!near) return null;
    const q = closestOnRect(p, near.rect);
    const c = rectCentre(near.rect);
    const d = Math.max(1e-6, dist(q, c));
    return { x: q.x + ((c.x - q.x) / d) * 2, z: q.z + ((c.z - q.z) / d) * 2 };
  }

  private alleyTarget(g: GameLike): Vec2 | null {
    const alleys = g.city.blocks.flatMap((b) => (b.alley ? [rectCentre(b.alley)] : []));
    const best = this.nearest(g.player.pos, alleys);
    return best && dist(best, g.player.pos) < 80 ? best : null;
  }

  private randomNear(p: Vec2): Vec2 {
    const a = this.rng.range(0, Math.PI * 2);
    const r = this.rng.range(5, 25);
    return { x: p.x + Math.cos(a) * r, z: p.z + Math.sin(a) * r };
  }

  private walk(g: GameLike, mode: { target: Vec2 | null; until: number }): PlayerInput {
    if (g.time > mode.until) {
      this.mode = { kind: "board", until: g.time + 40 };
      return IDLE;
    }
    if (!mode.target || dist(g.player.pos, mode.target) < 1) return IDLE;
    return this.walkTo(g.player, mode.target);
  }

  private walkTo(body: CarState, target: Vec2): PlayerInput {
    const far = dist(body.pos, target) > 15;
    return { ...IDLE, throttle: 1, handbrake: far, steer: steerToward(body.heading, angleTo(body.pos, target), 3) };
  }

  /** Walk to the nearest car and get in. When that takes too long, wander a little and try again. */
  private board(g: GameLike, mode: { until: number }): PlayerInput {
    const cars = [...g.parked.map((p) => p.car.pos), ...g.traffic.cars.map((t) => t.car.pos)];
    const car = this.nearest(g.player.pos, cars);
    if (!car || g.time > mode.until) {
      this.mode = this.newWalk(g, 3);
      return IDLE;
    }
    if (dist(car, g.player.pos) < this.game.ENTER_RANGE - 0.8) return this.tapExit();
    return this.walkTo(g.player, car);
  }
}
