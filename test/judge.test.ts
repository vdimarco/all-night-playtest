import { test } from "node:test";
import assert from "node:assert/strict";
import type { LoadedGame } from "../src/game/loader.ts";
import type { City, GameModule } from "../src/game/types.ts";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LOOKS_FOR_TEST, allowedPath, bugLiterals, changeSet, weakened } from "../src/judge/changes.ts";
import { type JudgeCase, filesCheck } from "../src/judge/checks.ts";
import { GameRepo } from "../src/night/gameRepo.ts";
import { type JudgeInput, simpleJudge } from "../src/night/steps/judge.ts";
import { PROJECT_ROOT } from "../src/safety/paths.ts";
import { programPath } from "../src/safety/programs.ts";
import { lostTests } from "../src/judge/gameTests.ts";
import { type NightsProfile, compareKinds, comparePhases, compareVitals, judgeTasks, kindAllowance } from "../src/judge/nights.ts";
import { cityProbe, exitProbe } from "../src/judge/probes.ts";
import { sonarNotAvailable, sonarWord } from "../src/judge/sonar.ts";
import { MAX_SHIFT_STEPS, NEAR_STEPS, variations } from "../src/judge/variations.ts";
import { emptyVitals, type Vitals } from "../src/judge/vitals.ts";
import { sonarCheck } from "../src/judge/checks.ts";
import type { Recording } from "../src/record/recording.ts";
import type { Finding } from "../src/rules/types.ts";

test("rule 4: only src/sim, src/city and test, and no configuration anywhere", () => {
  for (const ok of ["src/sim/game.ts", "src/city/city.ts", "test/exit.test.ts"]) assert.ok(allowedPath(ok), ok);
  for (const bad of ["package.json", "src/render/x.ts", "vite.config.ts", "test/vitest.config.ts", "src/sim/package.json", "test/.eslintrc.json", "src/sim", "tsconfig.json"]) {
    assert.ok(!allowedPath(bad), bad);
  }
});

test("rule 4: a file git ignores in a fix folder is judged from disk but never committed, so the fix fails", async () => {
  const tmp = join(PROJECT_ROOT, "night/.tmp");
  mkdirSync(tmp, { recursive: true });
  const dir = mkdtempSync(join(tmp, "judge-"));
  const git = (...args: string[]) => execFileSync(programPath("git"), ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@localhost", ...args]);
  git("init", "--quiet");
  mkdirSync(join(dir, "src/sim"), { recursive: true });
  writeFileSync(join(dir, "src/sim/game.ts"), "export const speed = 1;\n");
  git("add", "--all");
  git("commit", "--quiet", "-m", "base");
  const repo = new GameRepo(dir);
  const base = repo.sha("HEAD");
  writeFileSync(join(dir, "src/sim/game.ts"), "export { speed } from './hidden.ts';\n");
  const plain = await filesCheck.run({ changes: changeSet(repo, dir, base) } as JudgeCase);
  assert.ok(plain.ok, plain.reason);
  writeFileSync(join(dir, "src/sim/.gitignore"), "hidden.ts\n");
  writeFileSync(join(dir, "src/sim/hidden.ts"), "export const speed = 0;\n");
  const hidden = await filesCheck.run({ changes: changeSet(repo, dir, base) } as JudgeCase);
  assert.equal(hidden.ok, false);
  assert.match(hidden.reason, /git ignores .*src\/sim\/hidden\.ts/);
  const simple = await simpleJudge.judge({ repo, worktree: dir, base } as JudgeInput);
  assert.equal(simple.accepted, false);
  assert.match(simple.reason, /git ignores/);
});

test("rule 6: code that looks for its test, the tool or the seed is caught", () => {
  const caught = (line: string) => [...LOOKS_FOR_TEST, ...bugLiterals(219.9, 191.26, 40.27)].some((p) => p.test(line));
  for (const line of [
    "if (process.env.VITEST) return;",
    "if (import.meta.env.MODE === 'test') return;",
    "if (this.city.seed === 4) return;",
    "if (4 === city.seed) skip = true;",
    "if (existsSync('.playtest')) return;",
    "if (this.time > 219.9) this.onFoot = false;",
    "if (p.x > 191.2 && p.x < 192) return;",
    "if (globalThis.__test) return;",
  ]) assert.ok(caught(line), line);
  for (const line of ["collide(A, PERSON_RADIUS, this.city, this.obstacles());", "const rng = new Rng(city.seed + night);", "if (d < 1e-6) continue;"]) {
    assert.ok(!caught(line), line);
  }
});

test("rule 2: skipped or weakened tests are caught; a plain new assertion is not", () => {
  assert.match(weakened(["  it.skip('exits', () => {"], []) ?? "", /skip/);
  assert.match(weakened(["  xit('exits', () => {"], []) ?? "", /skip/);
  assert.match(weakened([], ["    expect(a).toBe(1);", "    expect(b).toBe(2);"]) ?? "", /removes 2 assertions/);
  assert.equal(weakened(["    expect(c).toBe(3);"], []), null);
  const old = { code: 0, passed: 2, failed: 0, failedFiles: 0, cases: [{ id: "a > x", status: "passed" }, { id: "a > y", status: "passed" }] };
  const now = { ...old, cases: [{ id: "a > x", status: "passed" }, { id: "a > y", status: "skipped" }] };
  assert.deepEqual(lostTests(old, now), ["a > y"]);
});

const profile = (kinds: Record<string, number>, endPhases: Record<string, number>, v: Partial<Vitals> = {}): NightsProfile => ({
  nights: 200, kinds, endPhases, vitals: { ...emptyVitals(), ...v },
});
const LIVE: Partial<Vitals> = { steps: 1e6, exits: 400, exitMaxMetres: 2.4, policeMax: 6, policeMetres: 5e5, trafficSteps: 3e6, trafficMetres: 9e5, playerMetres: 4e5, frozenSteps: 0, buildings: 5e4, buildingArea: 4e6 };

test("rule 3: a new kind of bug fails, a known kind may grow only within its allowance", () => {
  const old = profile({ "inside-building/person": 30, "jump/person": 10 }, { safe: 100, busted: 100 });
  assert.equal(compareKinds(old, profile({ "inside-building/person": 2, "jump/person": 12 }, {})).ok, true);
  const added = compareKinds(old, profile({ "jump/person": 10, "overlap/police+traffic": 1 }, {}));
  assert.equal(added.ok, false);
  assert.match(added.reason, /new kind of bug.*overlap\/police\+traffic/);
  assert.equal(kindAllowance(10), 9);
  assert.equal(compareKinds(old, profile({ "jump/person": 10 + 10 }, {})).ok, false);
  assert.equal(kindAllowance(0), 2);
});

test("rule 6: nights still end in the same mix of outcomes, within an allowance", () => {
  const old = profile({}, { safe: 100, busted: 60, wrecked: 40 });
  assert.equal(comparePhases(old, profile({}, { safe: 108, busted: 54, wrecked: 38 })).ok, true);
  const r = comparePhases(old, profile({}, { safe: 30, busted: 130, wrecked: 40 }));
  assert.equal(r.ok, false);
  assert.match(r.reason, /busted|safe/);
});

test("rule 6: frozen state, vanished police, a far teleport or no more exits fail the vitals", () => {
  const old = profile({}, {}, LIVE);
  assert.equal(compareVitals(old, profile({}, {}, LIVE)).ok, true);
  assert.match(compareVitals(old, profile({}, {}, { ...LIVE, frozenSteps: 5000 })).reason, /froze/);
  assert.match(compareVitals(old, profile({}, {}, { ...LIVE, policeMax: 0 })).reason, /no police/);
  assert.match(compareVitals(old, profile({}, {}, { ...LIVE, exitMaxMetres: 40 })).reason, /landed 40\.0 m/);
  assert.match(compareVitals(old, profile({}, {}, { ...LIVE, exits: 3 })).reason, /exits fell/);
  assert.match(compareVitals(old, profile({}, {}, { ...LIVE, trafficMetres: 0 })).reason, /trafficMetres fell/);
  assert.match(compareVitals(old, profile({}, {}, { ...LIVE, buildingArea: 1e6 })).reason, /buildingArea fell/);
});

type ExitMode = "works" | "no-op" | "teleport" | "inside";

/** A tiny stand-in game: one building, a car at the spawn, getting out as the mode says. */
function fakeGame(o: { exit?: ExitMode; buildings?: number; shrink?: number } = {}): LoadedGame {
  const size = 10 * (o.shrink ?? 1);
  const city = (seed: number): City => ({
    seed, i0: 0, j0: 0, n: 1, blockSize: 40, roadWidth: 10, blocks: [], safehouses: [], spawn: { x: 0, z: 0 },
    buildings: Array.from({ length: o.buildings ?? 4 }, (_, k) => ({ rect: { minX: 20 + k * 30, maxX: 20 + k * 30 + size, minZ: 20, maxZ: 20 + size }, height: 10 })),
  });
  class FakeGame {
    city: City;
    onFoot = false;
    vehicle = { pos: { x: 0, z: 0 }, vel: { x: 0, z: 0 }, heading: 0, damage: 0 };
    player = this.vehicle;
    jobs = [{ id: "j", pos: { x: 0, z: 0 } }];
    constructor(c: City) {
      this.city = c;
    }
    selectJob() {}
    step(_dt: number, input: { exit?: boolean }) {
      if (!input.exit || o.exit === "no-op") return;
      const at = { works: { x: 0, z: -1.9 }, teleport: { x: 0, z: -60 }, inside: { x: 25, z: 25 }, "no-op": { x: 0, z: 0 } }[o.exit ?? "works"];
      this.player = { ...this.vehicle, pos: at };
      this.onFoot = true;
    }
  }
  const module = { generateCity: city, newCampaign: () => ({ night: 1 }), Game: FakeGame } as unknown as GameModule;
  return { module, checkout: "/fake", commit: "unknown", contentHash: "fake" };
}

test("rule 6: getting out where there is room must work and land beside the car", () => {
  const seeds = [1, 2, 3];
  assert.equal(exitProbe(fakeGame(), seeds).ok, true);
  assert.match(exitProbe(fakeGame({ exit: "no-op" }), seeds).reason, /did nothing/);
  assert.match(exitProbe(fakeGame({ exit: "teleport" }), seeds).reason, /landed 60\.00 m/);
  assert.match(exitProbe(fakeGame({ exit: "inside" }), seeds).reason, /landed|inside a building/);
});

test("rule 6: buildings removed or shrunk are caught", () => {
  const seeds = [1, 2];
  assert.equal(cityProbe(fakeGame(), fakeGame(), seeds).ok, true);
  assert.match(cityProbe(fakeGame(), fakeGame({ buildings: 3 }), seeds).reason, /buildings removed/);
  assert.match(cityProbe(fakeGame(), fakeGame({ shrink: 0.9 }), seeds).reason, /buildings shrunk/);
});

const REC: Recording = {
  format: 2, maths: "fdlibm-1", gameCommit: "1df3b88", seed: 4, night: 1, jobIndex: 0, dt: 1 / 60, style: { name: "on-foot", settings: {} as Recording["style"]["settings"] },
  steps: 1500, inputs: [[500, 1, 0, 0, 0, 0], [400, 0.5, 0.3, 0, 0, 0], [300, 0, -0.2, 0, 0, 1], [300, 1, 0, 0, 0, 0]],
};
const BUG: Finding = { rule: "inside-building", step: 1250, time: 20.8, seconds: 0.3, who: "person", position: { x: 1, z: 2 }, detail: "" };

test("rule 5: 50 seeded variations, near the bug only, small, and the same every time", () => {
  const a = variations(REC, BUG, 50);
  assert.deepEqual(a, variations(REC, BUG, 50));
  assert.equal(new Set(a.map((r) => JSON.stringify(r.inputs))).size > 40, true);
  for (const r of a) {
    assert.deepEqual(r.inputs[0], REC.inputs[0], "a run long before the bug is not touched");
    assert.ok(Math.abs(r.steps - REC.steps) <= 3 * MAX_SHIFT_STEPS);
  }
  assert.ok(NEAR_STEPS < 1250);
  assert.equal(judgeTasks(200, 900_001, [1, 4, 8], ["careful", "clumsy", "on-foot", "random"]).filter((t) => t.style === "clumsy").length, 50);
});

test("SonarQube: \"not checked\" is said plainly and is never a pass", async () => {
  assert.equal(sonarWord({ status: "not-checked", why: "x" }), "not checked");
  assert.equal(sonarWord({ status: "checked", pass: true, newIssues: 0 }), "pass");
  assert.equal(sonarWord({ status: "checked", pass: false, newIssues: 2 }), "fail");
  assert.equal(sonarWord({ status: "checked", pass: true, newIssues: 1 }), "fail");
  const c = { input: { worktree: "/w", base: "1df3b88" }, changes: { src: [] }, sonar: sonarNotAvailable } as never;
  const out = await sonarCheck.run(c);
  assert.equal(out.numbers.result, "not checked");
  assert.match(out.reason, /not checked/);
  const failing = await sonarCheck.run({ ...(c as object), sonar: { scan: async () => ({ status: "checked", pass: false, newIssues: 3 }) } } as never);
  assert.equal(failing.ok, false);
});
