import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { killTest } from "../src/killtest/killTest.ts";
import {
  FINAL_RESULTS, SOURCE_GAME, commitsFor, entriesOf, makeScratch, nightBranch, startNight, stopChild, waitForLog, worktreesLeft,
} from "../src/killtest/scenario.ts";
import { FIXER_ENV_NAMES } from "../src/night/fixer.ts";
import { byCodeUnit } from "../src/util/order.ts";

const noGame = !existsSync(join(SOURCE_GAME, "src/sim/game.ts"));
const quiet = () => {};

test("kill -9 during fix: the same command continues at fix, commits once, and the log shows both pids", { skip: noGame, timeout: 300_000 }, async () => {
  const r = await killTest({ real: false, print: quiet, secret: "sk-fake-parent-secret" });
  for (const [check, pass] of Object.entries(r.checks)) assert.ok(pass, check);
  assert.equal(r.commits, 1);
  assert.ok(r.fixerEnv.length >= 2, "the stand-in ran before and after the kill");
  for (const env of r.fixerEnv) assert.deepEqual(env, [...FIXER_ENV_NAMES].sort(byCodeUnit), "only the listed variables reach the Fixer");
});

test("exit 75 once: logged, the bug goes back without using an attempt, then the next try fixes it", { skip: noGame, timeout: 300_000 }, async () => {
  const s = makeScratch({ real: false, script: ["75", "fix"] });
  const child = startNight(s);
  try {
    await waitForLog(s, (e) => e.step === "bug" && FINAL_RESULTS.has(e.result), 240_000, quiet);
  } finally {
    await stopChild(child, "SIGTERM");
  }
  const entries = entriesOf(s);
  const bug = entries.find((e) => e.step === "fix" && e.result === "start")!.bug!;
  const results = entries.filter((e) => e.bug === bug && ["fix", "judge", "bug"].includes(e.step)).map((e) => `${e.step} ${e.result}`);
  assert.ok(results.includes("fix unavailable"), results.join(", "));
  assert.ok(results.includes("bug requeued"), results.join(", "));
  assert.equal(entries.filter((e) => e.step === "judge").length, 1, "the unavailable run was not judged, so it used no attempt");
  assert.equal(results.at(-1), "bug committed");
  assert.equal(commitsFor(s, nightBranch(entries), bug), 1);
  assert.deepEqual(worktreesLeft(s), []);
  assert.ok(entries.some((e) => e.step === "night" && e.result === "stop"), "SIGTERM stopped the night cleanly");
});
