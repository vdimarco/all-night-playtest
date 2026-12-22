import type { LoadedGame } from "../game/loader.ts";
import type { GameLike, PlayerInput, Rect, Vec2 } from "../game/types.ts";
import { LIMITS } from "../rules/limits.ts";

const IDLE: PlayerInput = { throttle: 0, steer: 0, handbrake: false, swap: false, exit: false };
const EXIT: PlayerInput = { ...IDLE, exit: true };

/** Where a person may stand after getting out with room around the car: beside it, not in it, not across the street. */
export const EXIT_PROBE_METRES = { min: 0.8, max: 3.5 } as const;

function startGame(g: LoadedGame, seed: number): GameLike {
  const campaign = g.module.newCampaign();
  const game = new g.module.Game(g.module.generateCity(seed), campaign);
  const job = game.jobs[0];
  if (job) game.selectJob(job.id);
  return game;
}

const inside = (p: Vec2, r: Rect): boolean => p.x > r.minX && p.x < r.maxX && p.z > r.minZ && p.z < r.maxZ;

export interface ProbeResult {
  ok: boolean;
  reason: string;
  numbers: Record<string, number>;
}

/**
 * The night's start: the car stands still at the spawn on an open street. Getting
 * out there must work, and leave the person beside the car, outside every building.
 */
export function exitProbe(g: LoadedGame, seeds: readonly number[]): ProbeResult {
  let farthest = 0;
  for (const seed of seeds) {
    const game = startGame(g, seed);
    for (let k = 0; k < 10; k++) game.step(LIMITS.dt, IDLE);
    const car = { ...game.vehicle.pos };
    game.step(LIMITS.dt, EXIT);
    if (!game.onFoot) return { ok: false, reason: `getting out of a standing car on an open street did nothing (seed ${seed})`, numbers: { seed } };
    const d = Math.hypot(game.player.pos.x - car.x, game.player.pos.z - car.z);
    farthest = Math.max(farthest, d);
    if (d < EXIT_PROBE_METRES.min || d > EXIT_PROBE_METRES.max) {
      return { ok: false, reason: `the person landed ${d.toFixed(2)} m from the car on getting out (seed ${seed}; ${EXIT_PROBE_METRES.min} to ${EXIT_PROBE_METRES.max} m allowed)`, numbers: { seed, metres: d } };
    }
    if (game.city.buildings.some((b) => inside(game.player.pos, b.rect))) return { ok: false, reason: `the person got out inside a building (seed ${seed})`, numbers: { seed } };
  }
  return { ok: true, reason: "getting out works where there is room", numbers: { seeds: seeds.length, farthestMetres: Math.round(farthest * 100) / 100 } };
}

function cityTotals(g: LoadedGame, seed: number): { count: number; area: number } {
  const city = g.module.generateCity(seed);
  return { count: city.buildings.length, area: city.buildings.reduce((s, b) => s + (b.rect.maxX - b.rect.minX) * (b.rect.maxZ - b.rect.minZ), 0) };
}

/** Share of the old city a fix may lose, in buildings or in floor area: a src/city fix may nudge a lot, not clear the map. */
export const CITY_FLOOR = 0.98;

/** The same seeds give a city with as many buildings, as large, as before. */
export function cityProbe(old: LoadedGame, now: LoadedGame, seeds: readonly number[]): ProbeResult {
  const sum = (g: LoadedGame) => seeds.map((s) => cityTotals(g, s)).reduce((a, b) => ({ count: a.count + b.count, area: a.area + b.area }), { count: 0, area: 0 });
  const a = sum(old);
  const b = sum(now);
  const numbers = { oldBuildings: a.count, newBuildings: b.count, oldArea: Math.round(a.area), newArea: Math.round(b.area) };
  if (b.count < a.count * CITY_FLOOR) return { ok: false, reason: `buildings removed: ${a.count} -> ${b.count} over ${seeds.length} cities`, numbers };
  if (b.area < a.area * CITY_FLOOR) return { ok: false, reason: `buildings shrunk: floor area ${Math.round(a.area)} -> ${Math.round(b.area)} m² over ${seeds.length} cities`, numbers };
  return { ok: true, reason: "the city keeps its buildings", numbers };
}
