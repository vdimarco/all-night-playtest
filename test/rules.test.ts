import { test } from "node:test";
import assert from "node:assert/strict";
import type { Rect } from "../src/game/types.ts";
import { endlessNightRule } from "../src/rules/endlessNight.ts";
import { insideBuildingRule } from "../src/rules/insideBuilding.ts";
import { jumpRule } from "../src/rules/jump.ts";
import { notANumberRule } from "../src/rules/notANumber.ts";
import { overlapDepth, overlapRule } from "../src/rules/overlap.ts";
import { stuckRule } from "../src/rules/stuck.ts";
import type { Finding, Rule } from "../src/rules/types.ts";
import type { Body, Frame } from "../src/world/frame.ts";

const dt = 1 / 60;
const wall: Rect = { minX: 0, maxX: 10, minZ: 0, maxZ: 10 };

function body(over: Partial<Body> = {}): Body {
  return { key: 1, who: "person", kind: "person", pos: { x: -5, z: -5 }, vel: { x: 0, z: 0 }, heading: 0, damage: 0, radius: 0.45, half: 0, ...over };
}

function frame(step: number, bodies: Body[], over: Partial<Frame> = {}): Frame {
  return { step, time: step * dt, dt, phase: "escape", over: false, bodies, buildings: [wall], map: { alleys: [], roadblocks: [], blockSize: 44, roadWidth: 14 }, heat: 1, budget: 4, timers: { time: step * dt }, ...over };
}

/** Feed frames built from `at(step)` for steps 1..n, then finish. */
function run(rule: Rule, n: number, at: (step: number) => Body[], over: Partial<Frame> = {}): Finding[] {
  const out: Finding[] = [];
  let last = frame(0, []);
  for (let s = 1; s <= n; s++) {
    last = frame(s, at(s), over);
    out.push(...rule.check(last));
  }
  return [...out, ...rule.finish(last)];
}

test("inside-building: a brief contact is not reported, a long stay is, with its length", () => {
  const inside = (from: number, to: number) => (s: number) => [body({ pos: s >= from && s <= to ? { x: 5, z: 5 } : { x: -5, z: -5 } })];
  assert.deepEqual(run(insideBuildingRule(), 60, inside(10, 20)), []);
  const [f, ...rest] = run(insideBuildingRule(), 120, inside(10, 81));
  assert.equal(rest.length, 0);
  assert.equal(f?.rule, "inside-building");
  assert.equal(f?.step, 10);
  assert.equal(f?.seconds, 1.2);
  assert.equal(f?.who, "person");
});

test("inside-building: still inside at the end of the run is reported", () => {
  const found = run(insideBuildingRule(), 30, () => [body({ pos: { x: 1, z: 1 } })]);
  assert.equal(found.length, 1);
  assert.equal(found[0]?.seconds, 0.5);
});

test("jump: moving at speed is fine, a teleport is not, and a new body is not a jump", () => {
  const fast = (s: number) => [body({ kind: "car", pos: { x: s * 0.5, z: 0 }, vel: { x: 30, z: 0 } })];
  assert.deepEqual(run(jumpRule(), 30, fast), []);
  const teleport = (s: number) => [body({ pos: { x: s < 10 ? 0 : 50, z: 0 } })];
  const found = run(jumpRule(), 20, teleport);
  assert.equal(found.length, 1);
  assert.equal(found[0]?.step, 10);
  const recycled = (s: number) => [body({ key: s < 10 ? 1 : 2, pos: { x: s < 10 ? 0 : 50, z: 0 } })];
  assert.deepEqual(run(jumpRule(), 20, recycled), []);
});

test("overlap: capsule depth uses the car's length, and only long deep overlaps count", () => {
  const car = (key: number, x: number, heading = 0) => body({ key, who: `traffic ${key}`, kind: "car", pos: { x, z: 0 }, heading, radius: 1, half: 1.35 });
  // Nose to tail along x: cores end 2.7 apart at centre distance 5.4, so 3.2 apart they overlap by 1.5.
  assert.ok(Math.abs(overlapDepth(car(1, 0), car(2, 3.2)) - 1.5) < 1e-9);
  // Side by side the same centres 3.2 apart do not touch.
  assert.ok(overlapDepth(car(1, 0, Math.PI / 2), car(2, 3.2, Math.PI / 2)) < 0);
  assert.deepEqual(run(overlapRule(), 20, () => [car(1, 0), car(2, 3.2)]), []);
  const found = run(overlapRule(), 60, () => [car(1, 0), car(2, 3.2)]);
  assert.equal(found.length, 1);
  assert.equal(found[0]?.who, "traffic 1 + traffic 2");
  // A person is not a car.
  assert.deepEqual(run(overlapRule(), 60, () => [body({ pos: { x: 0, z: 0 } }), car(2, 0.5)]), []);
});

test("stuck: police far from its goal and free traffic are reported; braking traffic is not", () => {
  const police = body({ kind: "car", who: "police 1", police: { id: 1, mode: "pursue", goal: { x: 200, z: 0 } } });
  assert.equal(run(stuckRule(), 60 * 21, () => [police]).length, 1);
  assert.equal(run(stuckRule(), 60 * 19, () => [police]).length, 0);
  const arrived = body({ kind: "car", who: "police 1", police: { id: 1, mode: "search", goal: { x: -4, z: -5 } } });
  assert.equal(run(stuckRule(), 60 * 21, () => [arrived]).length, 0);
  const free = body({ kind: "car", who: "traffic 3", traffic: { braking: false, stunned: 0 } });
  const waiting = body({ kind: "car", who: "traffic 3", traffic: { braking: true, stunned: 0 } });
  assert.equal(run(stuckRule(), 60 * 21, () => [free]).length, 1);
  assert.equal(run(stuckRule(), 60 * 21, () => [waiting]).length, 0);
});

test("endless-night: reported once past the limit, only for a trying player", () => {
  const rule = endlessNightRule(true, 1);
  assert.equal(run(rule, 120, () => [body()]).length, 1);
  assert.equal(run(endlessNightRule(false, 1), 120, () => [body()]).length, 0);
  assert.equal(run(endlessNightRule(true, 1), 120, () => [body()], { over: true }).length, 0);
});

test("not-a-number: each bad value is reported once, in bodies and game values", () => {
  const bad = (s: number) => [body({ vel: { x: s > 5 ? Number.NaN : 0, z: 0 } })];
  const found = run(notANumberRule(), 20, bad);
  assert.equal(found.length, 1);
  assert.match(found[0]?.detail ?? "", /vel.x is NaN/);
  const heat = run(notANumberRule(), 3, () => [body()], { heat: Number.POSITIVE_INFINITY });
  assert.equal(heat.length, 1);
  assert.equal(heat[0]?.who, "game");
});
