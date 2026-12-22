import type { Rect, Vec2 } from "../game/types.ts";
import { overlapDepth } from "../rules/overlap.ts";
import type { Finding } from "../rules/types.ts";
import { byCodeUnit } from "../util/order.ts";
import type { Body, Frame, MapView } from "../world/frame.ts";

/** The kind of thing a finding is about. */
export type Thing = "player-car" | "person" | "police" | "traffic" | "parked" | "game";

/** What the thing was doing in the seconds just before the finding started. */
export type Before = "got-out" | "got-in" | "spawned" | "mode-change" | "car-contact" | "into-wall" | "moving" | "still";

/** What kind of spot it was in. */
export type Spot = "roadblock" | "alley" | "building-edge" | "crossing" | "road" | "block";

/** A situation describes the cause, not the city: the same bug in two cities has one situation. */
export interface Situation {
  /** One thing, or two joined with "+" for an overlap, sorted. */
  thing: string;
  before: Before;
  spot: Spot;
}

/** Steps looked back for an event that changes who the thing is: got out or in, spawned, police mode. */
export const CHANGE_WINDOW_STEPS = 120;
/** Steps looked back for a push: a car touching it or it driving into a wall. */
export const PUSH_WINDOW_STEPS = 60;
/** Steps back for the spot: where the thing came from, not the inside of the wall it ended in. */
const SPOT_LOOKBACK_STEPS = 30;
const WALL_SPEED = 3;
const WALL_GAP = 0.3;
const CONTACT_GAP = 0.1;

export function thingOf(who: string): Thing {
  if (who === "player car") return "player-car";
  if (who === "person") return "person";
  const word = who.split(" ")[0];
  return word === "police" || word === "traffic" || word === "parked" ? word : "game";
}

/** "police 3 + traffic 7" gives "police+traffic". */
export function thingsOf(who: string): string {
  return who.split(" + ").map(thingOf).sort(byCodeUnit).join("+");
}

/** Distance from a point to a rectangle, 0 inside it. */
export function rectGap(p: Vec2, r: Rect): number {
  return Math.hypot(Math.max(r.minX - p.x, 0, p.x - r.maxX), Math.max(r.minZ - p.z, 0, p.z - r.maxZ));
}

const near = (p: Vec2, rects: readonly Rect[], metres: number): boolean => rects.some((r) => rectGap(p, r) <= metres);

function onRoad(v: number, m: MapView): boolean {
  const step = m.blockSize + m.roadWidth;
  return ((v % step) + step) % step < m.roadWidth;
}

export function spotAt(p: Vec2, frame: Frame): Spot {
  if (near(p, frame.map.roadblocks, 3)) return "roadblock";
  if (near(p, frame.map.alleys, 0)) return "alley";
  if (near(p, frame.buildings, 1.5)) return "building-edge";
  const x = onRoad(p.x, frame.map);
  const z = onRoad(p.z, frame.map);
  if (x && z) return "crossing";
  return x || z ? "road" : "block";
}

/** The body a finding names in a frame: same name, nearest to the finding's position. */
export function findBody(frame: Frame, who: string, pos: Vec2): Body | undefined {
  const name = who.split(" + ")[0];
  let best: Body | undefined;
  let bestD = Number.POSITIVE_INFINITY;
  for (const b of frame.bodies) {
    if (b.who !== name) continue;
    const d = Math.hypot(b.pos.x - pos.x, b.pos.z - pos.z);
    if (d < bestD) [best, bestD] = [b, d];
  }
  return best;
}

const bodyIn = (frame: Frame, key: number): Body | undefined => frame.bodies.find((b) => b.key === key);
const speed = (b: Body): number => Math.hypot(b.vel.x, b.vel.z);

/** The last `steps` frames of the history, oldest first, ending at the finding's frame. */
const lastFrames = (history: readonly Frame[], steps: number): readonly Frame[] => history.slice(Math.max(0, history.length - 1 - steps));

/** The key was missing, or had another name, at the start of the window. */
function changedName(history: readonly Frame[], b: Body): boolean {
  const first = lastFrames(history, CHANGE_WINDOW_STEPS)[0];
  if (!first || first.step === history[history.length - 1]?.step || first.step <= 1) return false;
  const then = bodyIn(first, b.key);
  return !then || then.who !== b.who;
}

function policeModeChanged(history: readonly Frame[], b: Body): boolean {
  if (!b.police) return false;
  return lastFrames(history, CHANGE_WINDOW_STEPS).some((f) => {
    const then = bodyIn(f, b.key);
    return !!then?.police && then.police.mode !== b.police?.mode;
  });
}

function touchedByCar(frame: Frame, me: Body): boolean {
  return frame.bodies.some((o) => o.key !== me.key && o.kind === "car" && overlapDepth(me, o) > -CONTACT_GAP);
}

function hadCarContact(history: readonly Frame[], key: number): boolean {
  return lastFrames(history, PUSH_WINDOW_STEPS).some((f) => {
    const me = bodyIn(f, key);
    return !!me && touchedByCar(f, me);
  });
}

function droveIntoWall(history: readonly Frame[], key: number): boolean {
  return lastFrames(history, PUSH_WINDOW_STEPS).some((f) => {
    const me = bodyIn(f, key);
    return !!me && speed(me) >= WALL_SPEED && near(me.pos, f.buildings, me.radius + me.half + WALL_GAP);
  });
}

function changeEvent(thing: Thing, history: readonly Frame[], b: Body): Before | null {
  const changed = changedName(history, b);
  if (thing === "person" && changed) return "got-out";
  if (thing === "player-car" && changed) return "got-in";
  if ((thing === "police" || thing === "traffic") && changed) return "spawned";
  return policeModeChanged(history, b) ? "mode-change" : null;
}

/** What the body was doing just before: the first of these that happened, most telling first. */
export function beforeOf(thing: Thing, history: readonly Frame[], b: Body): Before {
  const change = changeEvent(thing, history, b);
  if (change) return change;
  if (hadCarContact(history, b.key)) return "car-contact";
  if (droveIntoWall(history, b.key)) return "into-wall";
  return speed(b) >= 0.5 ? "moving" : "still";
}

/** Where the body was a moment before the finding started, so a centre inside a wall shows where it came from. */
function spotBefore(history: readonly Frame[], b: Body, fallback: Vec2): Spot {
  const now = history[history.length - 1]!;
  for (const f of lastFrames(history, SPOT_LOOKBACK_STEPS)) {
    const then = bodyIn(f, b.key);
    if (then) return spotAt(then.pos, f);
  }
  return spotAt(fallback, now);
}

/**
 * The situation of a finding, from the frames up to and including its first step.
 * History must end at `finding.step`.
 */
export function situationOf(finding: Finding, history: readonly Frame[]): Situation {
  const thing = thingsOf(finding.who);
  const now = history[history.length - 1];
  if (!now || now.step !== finding.step) throw new Error(`history ends at step ${now?.step}, finding starts at ${finding.step}`);
  const b = findBody(now, finding.who, finding.position);
  if (!b) return { thing, before: "still", spot: spotAt(finding.position, now) };
  return { thing, before: beforeOf(thingOf(b.who), history, b), spot: spotBefore(history, b, finding.position) };
}

export const situationText = (s: Situation): string => `${s.thing}/${s.before}/${s.spot}`;
