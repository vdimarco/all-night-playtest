import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type LoadedGame, loadGame } from "../src/game/loader.ts";
import { searchVariants } from "../src/run/search.ts";
import { type InputRun, type Recording, expandInputs, parseRecording } from "../src/record/recording.ts";
import type { Finding } from "../src/rules/types.ts";
import { replay } from "../src/run/night.ts";
import { shrink } from "../src/shrink/shrink.ts";

/**
 * A tiny fake game: a person walks along x at `throttle` metres a step. A
 * building starts at x = 20; reaching it is an inside-building finding there.
 */
function fakeGame(rec: Recording): Finding[] {
  let x = 0;
  let step = 0;
  for (const input of expandInputs(rec.inputs)) {
    step++;
    x += input.throttle;
    if (x >= 20) return [{ rule: "inside-building", step, time: step * rec.dt, seconds: 0.25, who: "person", position: { x: 20, z: 0 }, detail: "fake" }];
  }
  return [];
}

function fakeRecording(inputs: InputRun[]): Recording {
  const steps = inputs.reduce((s, r) => s + r[0], 0);
  return { format: 2, maths: "fdlibm-1", gameCommit: "fake", seed: 1, night: 1, jobIndex: 0, dt: 1 / 60, style: { name: "fake", settings: {} as Recording["style"]["settings"] }, steps, inputs };
}

const noisy = fakeRecording([
  [50, 0, 0, 0, 0, 0],
  [10, 0.5, 0.2, 0, 0, 0],
  [30, -0.3, -1, 1, 0, 0],
  [40, 1, 0, 0, 0, 1],
  [100, 0, 0.5, 0, 1, 0],
]);

test("shrinker on a fake game: cuts the end, then drops the stretches the bug does not need", () => {
  const [want] = fakeGame(noisy);
  assert.ok(want);
  const r = shrink(noisy, want, fakeGame);
  assert.equal(r.stepsBefore, 230);
  assert.equal(r.stepsAfter, 20, "twenty steps of full throttle is the shortest walk to the wall");
  assert.deepEqual(r.recording.inputs, [[20, 1, 0, 0, 0, 1]]);
  assert.equal(r.stoppedBy, "done");
  assert.deepEqual(fakeGame(r.recording)[0]?.position, want.position);
});

test("shrinker stops at its replay limit and still checks the result twice", () => {
  const [want] = fakeGame(noisy);
  const r = shrink(noisy, want!, fakeGame, { maxReplays: 6 });
  assert.equal(r.stoppedBy, "replays");
  assert.equal(r.replays, 6);
  assert.ok(r.stepsAfter < r.stepsBefore);
});

test("shrinker refuses a finding the recording does not give", () => {
  const other: Finding = { rule: "jump", step: 1, time: 0, seconds: 0, who: "person", position: { x: 20, z: 0 }, detail: "" };
  assert.throws(() => shrink(noisy, other, fakeGame), /does not replay to the same finding twice/);
});

const GAME = resolve(import.meta.dirname, "../night/game");
const REC = resolve(import.meta.dirname, "../night/recordings/s4-n1-on-foot-inside-building.json");

/** The saved recording, or the same one found again as the Players test finds it (CI has no night/ folder; an old saved one no longer replays). */
function seed4Recording(game: LoadedGame): Recording {
  if (existsSync(REC)) {
    try {
      return parseRecording(readFileSync(REC, "utf8"));
    } catch {
      // saved by an older version (format 1): find it again below
    }
  }
  const found = searchVariants(game, { seed: 4, night: 1, style: "on-foot", variant: 0, tries: 400, want: "inside-building:person" });
  if (!found) throw new Error("no seed 4, night 1 person-inside-building recording");
  return found.result.recording;
}

test("shrinker on the real seed 4, night 1 person-inside-building recording", { skip: !existsSync(join(GAME, "src/sim/game.ts")) }, async () => {
  const game = await loadGame(GAME);
  const rec = seed4Recording(game);
  const play = (x: Recording) => replay(x, game).findings;
  const want = play(rec).find((f) => f.rule === "inside-building" && f.who === "person");
  assert.ok(want);
  const r = shrink(rec, want, play, { maxReplays: 150, maxSeconds: 30 });
  assert.ok(r.stepsAfter < r.stepsBefore / 2, `${r.stepsBefore} -> ${r.stepsAfter}`);
  assert.ok(r.replays <= 150);
  for (let k = 0; k < 2; k++) {
    const again = play(r.recording).find((f) => f.rule === "inside-building" && f.who === "person");
    assert.deepEqual(again, r.finding);
  }
});
