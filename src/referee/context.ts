import { readFileSync } from "node:fs";
import { join } from "node:path";
import { thingOf } from "../bugs/situation.ts";
import type { LoadedGame } from "../game/loader.ts";
import { type Recording, truncate } from "../record/recording.ts";
import type { Finding } from "../rules/types.ts";
import { replay } from "../run/night.ts";
import type { Body, Frame } from "../world/frame.ts";

/** Where to look in the game for each kind of thing: the file and a line that starts the code that moves it. */
const CODE_AT: Record<string, { file: string; marker: string }> = {
  "got-out": { file: "src/sim/game.ts", marker: "toggleCar() {" },
  person: { file: "src/sim/game.ts", marker: "export function stepFoot(" },
  "player-car": { file: "src/sim/car.ts", marker: "export function collide(" },
  parked: { file: "src/sim/car.ts", marker: "export function collide(" },
  police: { file: "src/sim/driver.ts", marker: "update(car: CarState" },
  traffic: { file: "src/sim/traffic.ts", marker: "step(dt: number" },
  game: { file: "src/sim/game.ts", marker: "step(dt: number" },
};

export const CODE_LINES = 36;

/** About `CODE_LINES` lines of game code that move the thing, from the checkout. */
export function codeAround(checkout: string, finding: Finding, before: string): string {
  const thing = thingOf(finding.who.split(" + ")[0] ?? "");
  const at = (before === "got-out" ? CODE_AT["got-out"] : CODE_AT[thing]) ?? CODE_AT.game!;
  let lines: string[];
  try {
    lines = readFileSync(join(checkout, at.file), "utf8").split("\n");
  } catch {
    return `(${at.file} could not be read)`;
  }
  const start = Math.max(0, lines.findIndex((l) => l.includes(at.marker)));
  return [`// ${at.file}, from line ${start + 1}`, ...lines.slice(start, start + CODE_LINES)].join("\n");
}

/** Metres a map cell covers, and cells from the centre to the edge. */
export const MAP_CELL = 2;
export const MAP_REACH = 10;

const LETTER: Record<string, string> = { person: "P", "player-car": "C", parked: "k", police: "p", traffic: "t", game: "?" };

function cellOf(frame: Frame, x: number, z: number): string {
  const body = frame.bodies.find((b) => Math.abs(b.pos.x - x) < MAP_CELL / 2 && Math.abs(b.pos.z - z) < MAP_CELL / 2);
  if (body) return LETTER[thingOf(body.who)] ?? "?";
  return frame.buildings.some((r) => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) ? "#" : ".";
}

/** A text map round a point: # building, P person, C player car, k parked, p police, t traffic, . open. */
export function textMap(frame: Frame, at: { x: number; z: number }): string {
  const rows: string[] = [];
  for (let j = -MAP_REACH; j <= MAP_REACH; j++) {
    let row = "";
    for (let i = -MAP_REACH; i <= MAP_REACH; i++) row += cellOf(frame, at.x + i * MAP_CELL, at.z + j * MAP_CELL);
    rows.push(row);
  }
  const legend = `${MAP_CELL} m a cell, x to the right, z down, centred on x ${at.x}, z ${at.z}. # building, P person, C player car, k parked, p police, t traffic, . open`;
  return `${legend}\n${rows.join("\n")}`;
}

const near = (frame: Frame, b: Body): string => `${b.who} at x ${b.pos.x.toFixed(1)}, z ${b.pos.z.toFixed(1)}, speed ${Math.hypot(b.vel.x, b.vel.z).toFixed(1)} m/s`;

/** The map at the finding's first step, from a replay of the recording up to it. */
export function placeMap(rec: Recording, game: LoadedGame, finding: Finding): string {
  let last: Frame | null = null;
  replay(truncate(rec, finding.step), game, (f) => (last = f));
  const frame = last as Frame | null;
  if (!frame) return "(no frame at the finding)";
  const close = frame.bodies.filter((b) => Math.hypot(b.pos.x - finding.position.x, b.pos.z - finding.position.z) <= MAP_REACH * MAP_CELL);
  return `${textMap(frame, finding.position)}\nNearby: ${close.map((b) => near(frame, b)).join("; ") || "nothing"}`;
}
