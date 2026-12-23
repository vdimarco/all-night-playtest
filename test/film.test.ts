import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FIXER_LINE_MAX, type FilmFacts, captions, clock, factText, fixerLines, jumpMetres, measuredSentence, whoWords } from "../src/film/captions.ts";
import { titleHtml } from "../src/film/cards.ts";
import { CAMERA, bugCamera, focusWho, lineHitsTower, thingOf } from "../src/film/camera.ts";
import { clipPlan, frameCount, repeatsOf, slowSpan } from "../src/film/clipPlan.ts";
import { clipArgs } from "../src/film/ffmpeg.ts";
import { type FilmView, type PageWindow, SAVE_KEY, installPageControl, pageControlScript, parseSnapshot } from "../src/film/pageControl.ts";
import { allMatch, mismatchText } from "../src/film/pageHash.ts";
import { GPU_ARGS, SOFTWARE_ARGS, isSoftwareRenderer } from "../src/film/browser.ts";
import { isFilmProcess, lockFileOf, processesUsing, takeFilmLock } from "../src/film/lock.ts";
import { DEFAULT_FILM, parseFilmSettings } from "../src/film/settings.ts";
import { type LogEntry, appendLog, readLog } from "../src/log/runLog.ts";
import { browserFilmCrew, cpuList, finishFilms, nightFilms, redoFilms } from "../src/night/steps/film.ts";
import { fixerChange } from "../src/film/bugJob.ts";
import { MAX_FILM_STARTS, filmsToRedo, plannedFilms } from "../src/film/pending.ts";
import { jpegOf } from "../src/film/side.ts";
import { clearerExamples } from "../src/film/source.ts";
import type { InputRun } from "../src/record/recording.ts";
import { PROJECT_ROOT } from "../src/safety/paths.ts";

const DT = 1 / 60;

/** A stand-in page: the game's main.ts loop, reduced to what the control script meets. */
function fakePage(inputs: InputRun[], jobIndex = 1) {
  const store = new Map<string, string>();
  const hidden: string[] = [];
  const win: PageWindow & Record<string, unknown> = {
    performance: { now: () => 12345 },
    localStorage: { setItem: (k, v) => void store.set(k, v) },
    document: { getElementById: (id) => ({ classList: { remove: (c: string) => void hidden.push(`${id}.${c}`) } }) },
  };
  installPageControl(win, { saveKey: SAVE_KEY, night: 4, jobIndex, dt: DT, inputs });
  const calls: Array<{ dt: number; input: unknown }> = [];
  const game = {
    phase: "briefing",
    jobs: [{ id: "a" }, { id: "b" }],
    picked: "",
    events: [] as unknown[],
    hits: 0,
    selectJob(id: string) { this.picked = id; this.phase = "drive"; },
    step(dt: number, input: unknown) { calls.push({ dt, input }); },
    pedestrianHit() { this.hits++; },
  };
  win.__nightShift = { game };
  // main.ts: an accumulator that may call game.step several times a frame.
  let acc = 0;
  let last = win.performance.now();
  const frame = (now: number) => {
    acc += Math.min(0.1, (now - last) / 1000);
    last = now;
    while (acc >= DT) { game.step(DT, { throttle: 9, steer: 9, handbrake: false, swap: false }); acc -= DT; }
    game.pedestrianHit();
    win.requestAnimationFrame!(frame);
  };
  win.requestAnimationFrame!(frame);
  return { win, game, calls, store, hidden, film: win.__film! };
}

test("page control: the clock and frames are ours, and the campaign night is set before the game starts", () => {
  const p = fakePage([[3, 0.5, 0, 0, 0, 0]]);
  assert.equal(p.win.performance.now(), 0);
  assert.deepEqual(JSON.parse(p.store.get(SAVE_KEY)!), { night: 4 });
  assert.deepEqual(p.film.status(), { ready: true, done: 0, total: 3, phase: "briefing" });
});

test("page control: each stepping tick plays exactly the next saved input; extra calls and plain ticks do nothing", () => {
  const p = fakePage([[2, 0.5, -0.25, 1, 0, 0], [1, 0, 1, 0, 1, 1]]);
  assert.equal(p.film.tick(false), false);
  assert.equal(p.calls.length, 0);
  assert.equal(p.film.tick(true), true);
  assert.equal(p.game.picked, "b", "the recording's job is picked");
  assert.deepEqual(p.hidden, ["briefing.show"]);
  for (let k = 0; k < 5; k++) p.film.tick(false);
  assert.equal(p.film.tick(true), true);
  assert.equal(p.film.tick(true), true);
  assert.equal(p.film.tick(true), false, "no saved inputs left");
  assert.deepEqual(p.calls.map((c) => c.input), [
    { throttle: 0.5, steer: -0.25, handbrake: true, swap: false, exit: false },
    { throttle: 0.5, steer: -0.25, handbrake: true, swap: false, exit: false },
    { throttle: 0, steer: 1, handbrake: false, swap: true, exit: true },
  ]);
  assert.ok(p.calls.every((c) => c.dt === DT));
  assert.equal(p.game.hits, 0, "pedestrianHit is a no-op");
});

test("page control: one step per tick holds over a long run, though frames are a touch longer than a step", () => {
  const p = fakePage([[20000, 0, 0, 0, 0, 0]]);
  for (let k = 0; k < 20000; k++) assert.equal(p.film.tick(true), true, `tick ${k}`);
  assert.equal(p.calls.length, 20000);
});

test("page control: skip plays inputs without frames and empties events", () => {
  const p = fakePage([[10, 1, 0, 0, 0, 0]]);
  p.game.events.push("x");
  assert.equal(p.film.skip(4), 4);
  assert.equal(p.game.events.length, 0);
  assert.equal(p.film.skip(100), 10);
  assert.equal(p.calls.length, 10);
});

test("page control: the script text runs on its own, and snapshots keep NaN and Infinity", () => {
  const script = pageControlScript({ saveKey: SAVE_KEY, night: 1, jobIndex: 0, dt: DT, inputs: [[1, 0, 0, 0, 0, 0]] });
  const win: PageWindow = { performance: { now: () => 5 } };
  new Function("window", script)(win);
  assert.equal(win.performance.now(), 0);
  assert.ok(win.__film);
  assert.deepEqual(parseSnapshot(JSON.stringify({ a: { $num: "NaN" }, b: { $num: "-Infinity" }, c: 1 })), { a: NaN, b: -Infinity, c: 1 });
});

/** A stand-in for the game page with a renderer and canvases, for the film's camera and marks. */
function fakeDrawnPage(view: FilmView) {
  const log: string[] = [];
  const vec = () => ({ x: 0, y: 0, z: 0, set(x: number, y: number, z: number) { Object.assign(this, { x, y, z }); }, copy(o: { x: number; y: number; z: number }) { this.set(o.x, o.y, o.z); } });
  const identity = { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] };
  const camera = {
    position: vec(), up: vec(), fov: 58, far: 320, looked: [] as number[],
    lookAt(x: number, y: number, z: number) { this.looked = [x, y, z]; },
    updateProjectionMatrix() { log.push("projection"); },
    matrixWorldInverse: identity, projectionMatrix: identity,
  };
  const renderer = { camera, composer: { render: () => log.push(`draw from y ${camera.position.y}`) }, streamChunks: (x: number, z: number) => log.push(`city round ${x},${z}`) };
  const ctx: Record<string, unknown> & { ops: string[] } = { ops: [] };
  for (const op of ["drawImage", "beginPath", "moveTo", "lineTo", "stroke"]) ctx[op] = () => ctx.ops.push(op);
  ctx.setLineDash = (d: number[]) => ctx.ops.push(`dash ${d.join(",")}`);
  const canvas = { width: 960, height: 1080, toDataURL: () => "plain", classList: { remove() {} } };
  const copy = { width: 0, height: 0, getContext: () => ctx, toDataURL: () => "marked" };
  const win = { performance: { now: () => 0 }, document: { getElementById: () => canvas, createElement: () => copy } } as unknown as PageWindow & { __nightShift?: unknown };
  installPageControl(win, { saveKey: SAVE_KEY, night: 1, jobIndex: 0, dt: DT, inputs: [[4, 0, 0, 0, 0, 0]], view });
  const game = {
    phase: "drive", events: [], player: { pos: { x: 9, z: 9 } }, units: [], parked: [],
    traffic: { cars: [{ id: 1, car: { pos: { x: 0.1, z: 0.2 } } }] },
    step() {}, pedestrianHit() {},
  };
  win.__nightShift = { game, renderer };
  const frame = () => {
    game.step();
    renderer.composer.render();
    win.requestAnimationFrame!(frame);
  };
  win.requestAnimationFrame!(frame);
  return { film: win.__film!, camera, ctx, log };
}

const VIEW: FilmView = {
  camera: { position: { x: 1, y: 18, z: 2 }, target: { x: 5, y: 0, z: 6 }, up: { x: 0, y: 1, z: 0 }, fov: 55, elevation: 39 },
  mark: { thing: { kind: "traffic", id: 1 }, radius: 3, from: 2, to: 3 },
  ghost: { x: 0, z: 0, from: 3, to: 3 },
};

test("page control: the film's still camera is set after the renderer's own and before it draws", () => {
  const p = fakeDrawnPage(VIEW);
  assert.equal(p.film.shoot(), "plain");
  assert.deepEqual([p.camera.position.x, p.camera.position.y, p.camera.position.z], [1, 18, 2]);
  assert.deepEqual(p.camera.looked, [5, 0, 6]);
  assert.equal(p.camera.fov, 55);
  assert.deepEqual(p.log.slice(0, 3), ["projection", "city round 5,6", "draw from y 18"]);
  const own = fakeDrawnPage({ ...VIEW, camera: null });
  own.film.shoot();
  assert.deepEqual(own.log, ["draw from y 0"], "without a film camera the page's own is kept");
});

test("page control: the ring is drawn on a copy of the canvas from its first to its last step; the ghost and trail on the jump step", () => {
  const p = fakeDrawnPage(VIEW);
  const shots: Array<[string | null, string[]]> = [];
  for (let k = 0; k < 5; k++) {
    p.ctx.ops = [];
    shots.push([p.film.shoot(), [...p.ctx.ops]]);
  }
  assert.deepEqual(shots.map((s) => s[0]), ["plain", "marked", "marked", "plain", null]);
  const [, ring] = shots[1]!;
  assert.equal(ring[0], "drawImage");
  assert.ok(!ring.some((o) => o.startsWith("dash")), "no ghost before the jump");
  assert.equal(ring.filter((o) => o === "stroke").length, 1);
  const [, jump] = shots[2]!;
  assert.ok(jump.includes("dash 10,8"), "a dashed ghost ring");
  assert.equal(jump.filter((o) => o === "stroke").length, 3, "ghost ring, trail, ring");
  const after = fakeDrawnPage({ ...VIEW, ghost: null });
  after.film.shoot();
  after.film.shoot();
  after.ctx.ops = [];
  after.film.shoot();
  assert.equal(after.ctx.ops.filter((o) => o === "stroke").length, 1, "the after side has the ring only");
});

test("page control: the script text holds the camera and mark functions", () => {
  const script = pageControlScript({ saveKey: SAVE_KEY, night: 1, jobIndex: 0, dt: DT, inputs: [[1, 0, 0, 0, 0, 0]], view: VIEW });
  for (const f of ["aimCamera", "wrapRenderer", "project", "ring", "thingCar", "inSpan", "drawMarks", "pictureOf"]) assert.match(script, new RegExp(`function ${f}\\(`));
  const win: PageWindow = { performance: { now: () => 5 } };
  new Function("window", script)(win);
  assert.equal(win.__film!.shoot(), null, "nothing to play before the game starts");
});

test("clip plan: 3 s before, 2 s after, the moment slowed, hashes checked on the way", () => {
  const p = clipPlan(1000, 2000, DT);
  assert.equal(p.start, 820);
  assert.equal(p.end, 1120);
  assert.deepEqual([p.slowFrom, p.slowTo], [970, 1060]);
  assert.deepEqual(p.checks, [273, 546, 820, 1000, 1120]);
  assert.equal(repeatsOf(p, 969), 1);
  assert.equal(repeatsOf(p, 970), 4);
  assert.equal(frameCount(p), 301 + 91 * 3);
  assert.deepEqual(slowSpan(p, 60), { from: 150 / 60, to: (150 + 91 * 4) / 60 });
  const early = clipPlan(30, 40, DT);
  assert.equal(early.start, 1);
  assert.equal(early.end, 40);
  assert.deepEqual([p.markFrom, p.markTo, p.holdStep], [940, 1060, -1], "marked from a second before the bug to the end of the slow part");
});

test("clip plan: a jump is slowed 8 times and the frame right after it is held half a second", () => {
  const p = clipPlan(1000, 2000, DT, true);
  assert.equal(p.slowFactor, 8);
  assert.equal(repeatsOf(p, 999), 8);
  assert.equal(repeatsOf(p, 1000), 30);
  assert.equal(repeatsOf(p, 1001), 8);
  assert.equal(frameCount(p), 301 + 91 * 7 + (30 - 8));
  assert.deepEqual(slowSpan(p, 60), { from: 150 / 60, to: (150 + 91 * 8 + 22) / 60 });
});

const FACTS: FilmFacts = {
  name: "B001", seed: 1, night: 1, style: "random", rule: "inside-building", who: "person",
  before: { commit: "1df3b887d984", finding: { step: 16708, time: 278.47, seconds: 0.25 } },
  after: { commit: "a2215451e386", finding: null },
  slowFactor: 4,
};

test("captions: plain words, labels, bug, seed, night and the measured fact", () => {
  const c = captions(FACTS);
  assert.equal(c.heading, "Bug B001 · seed 1 · night 1");
  assert.equal(c.left.label, "Before (1df3b88)");
  assert.equal(c.right.label, "After (a221545)");
  assert.equal(c.left.fact, "The person was inside a building for 0.25 s, 4 min 38 s into the night");
  assert.equal(c.right.fact, "Same presses, no bug");
  assert.equal(c.slow, "Slowed down 4 times");
  assert.deepEqual(c.title, ["Bug B001", "The person was inside a building for 0.25 s"]);
  assert.deepEqual(c.fix, []);
  assert.equal(captions({ ...FACTS, name: "s4-n1-on-foot" }).heading, "Recording s4-n1-on-foot · seed 1 · night 1");
  assert.equal(captions({ ...FACTS, name: "B001r2" }).title[0], "Bug B001 (round 2)");
});

test("title card: a bug's clip shows what the Fixer changed on up to two lines cut at a word; a recording's does not", () => {
  const fixer = "Kept the person out of buildings by pushing them back to the pavement when a step would end inside a wall,\nand added a test";
  const fix = captions({ ...FACTS, fixer }).fix;
  assert.deepEqual(fix, [
    "Fix: Kept the person out of buildings by pushing them back to the",
    "pavement when a step would end inside a wall, and added a test",
  ]);
  const long = fixerLines(`${fixer} and also moved the parked cars away from the corners of every block`);
  assert.equal(long.length, 2);
  assert.ok(long.every((l) => l.length <= FIXER_LINE_MAX));
  assert.equal(long[1], "pavement when a step would end inside a wall, and added a test…");
  assert.ok(long.join(" ").length <= 131);
  assert.deepEqual(fixerLines("  Clamp   the step "), ["Fix: Clamp the step"]);
  assert.deepEqual(fixerLines(" \n "), []);
  assert.deepEqual(captions({ ...FACTS, name: "s4-n1", fixer }).fix, []);
  const html = titleHtml(captions({ ...FACTS, fixer }));
  assert.equal(html.split('class="fix').length - 1, 2);
});

const JUMP: FilmFacts = {
  name: "B003", seed: 4, night: 1, style: "on-foot", rule: "jump", who: "traffic 1",
  before: { commit: "1df3b887d984", finding: { step: 5000, time: 83.33, seconds: 0.02, detail: "moved 4.12 m in one step, speed allows 2.10 m" } },
  after: { commit: "a2215451e386", finding: null },
  slowFactor: 8,
};

test("captions: a jump says the measured metres and nothing more", () => {
  const c = captions(JUMP);
  assert.deepEqual(c.title, ["Bug B003", "Traffic car 1 was thrown 4.1 m in one step (its speed allows 2.1 m)"]);
  assert.equal(c.left.fact, "Traffic car 1 was thrown 4.1 m in one step (its speed allows 2.1 m), 1 min 23 s into the night");
  assert.equal(c.right.fact, "Same presses, no bug");
  assert.equal(c.slow, "Slowed down 8 times, held after the jump");
  assert.ok(!JSON.stringify(c).includes("across the map"));
  assert.deepEqual(jumpMetres("moved 4.12 m in one step, speed allows 2.10 m"), { moved: 4.12, allowed: 2.1 });
  assert.equal(jumpMetres("moved far"), null);
  const close = { step: 1, time: 1, seconds: 0.02, detail: "moved 2.14 m in one step, speed allows 2.10 m" };
  assert.equal(measuredSentence("jump", "person", close), "The person was thrown 2.14 m in one step (its speed allows 2.10 m)");
  assert.equal(measuredSentence("jump", "person", { ...close, detail: "" }), "The person moved further in one step than its speed allows");
});

test("captions: a plain measured sentence for each rule", () => {
  const f = { step: 1, time: 125, seconds: 0.8 };
  assert.equal(measuredSentence("overlap", "traffic 1 + police 2", { ...f, detail: "capsules overlap 1.23 m deep at first" }), "Traffic car 1 and police car 2 overlapped for 0.80 s (1.23 m deep at first)");
  assert.equal(measuredSentence("stuck", "police 3", { ...f, seconds: 20.5 }), "Police car 3 was stuck for 20.50 s");
  assert.equal(measuredSentence("endless-night", "player car", { ...f, time: 900 }), "The night had not ended after 15 min 0 s");
  assert.equal(measuredSentence("not-a-number", "player car", { ...f, detail: "pos.x is NaN" }), "The player's car got a broken number (pos.x is NaN)");
  assert.equal(factText("endless-night", "player car", { commit: "x", finding: { ...f, time: 900 } }), "The night had not ended after 15 min 0 s");
});

test("film camera: behind and above the car, 18 m up and 22 m back, raised over a building up to straight above", () => {
  const spot = { x: 100, z: 50 };
  const open = bugCamera(spot, 0, []);
  assert.ok(Math.abs(open.position.x - (100 - CAMERA.back)) < 1e-9 && Math.abs(open.position.y - CAMERA.up) < 1e-9 && open.position.z === 50);
  assert.deepEqual(open.target, { x: 100, y: 0, z: 50 });
  assert.deepEqual(open.up, { x: 0, y: 1, z: 0 });
  const facingZ = bugCamera(spot, Math.PI / 2, []);
  assert.ok(Math.abs(facingZ.position.x - 100) < 1e-9 && Math.abs(facingZ.position.z - (50 - CAMERA.back)) < 1e-9, "behind a car that faces +z");
  // A 12 m building 8 m behind the car stands in the low view only.
  const low = { rect: { minX: 88, maxX: 94, minZ: 40, maxZ: 60 }, height: 12 };
  const raised = bugCamera(spot, 0, [low]);
  assert.ok(raised.elevation > open.elevation && raised.elevation < 90, `elevation ${raised.elevation}`);
  assert.ok(!lineHitsTower(raised.position, { x: 100, y: CAMERA.seeHeight, z: 50 }, low));
  // A car beside a tall tower that covers every side but straight above.
  const wall = { rect: { minX: 70, maxX: 99.9, minZ: 0, maxZ: 100 }, height: 200 };
  const above = bugCamera(spot, 0, [wall]);
  assert.equal(above.elevation, 90);
  assert.ok(Math.abs(above.position.x - 100) < 1e-9 && above.position.y > 25);
  assert.deepEqual(above.up, { x: 1, y: 0, z: 0 });
  assert.ok(lineHitsTower({ x: 0, y: 1, z: 0 }, { x: 10, y: 1, z: 0 }, { rect: { minX: 4, maxX: 5, minZ: -1, maxZ: 1 }, height: 2 }));
  assert.ok(!lineHitsTower({ x: 0, y: 3, z: 0 }, { x: 10, y: 3, z: 0 }, { rect: { minX: 4, maxX: 5, minZ: -1, maxZ: 1 }, height: 2 }));
});

test("film camera: which thing is filmed", () => {
  assert.deepEqual(thingOf("traffic 1"), { kind: "traffic", id: 1 });
  assert.deepEqual(thingOf("police 12"), { kind: "police", id: 12 });
  assert.deepEqual(thingOf("person"), { kind: "player", id: 0 });
  assert.deepEqual(thingOf("player car + parked 3"), { kind: "parked", id: 3 });
  assert.equal(focusWho("player car + traffic 2"), "traffic 2");
  assert.equal(focusWho("player car"), "player car");
});

test("captions: who and time words", () => {
  assert.equal(whoWords("police 3"), "Police car 3");
  assert.equal(whoWords("police"), "The police");
  assert.equal(whoWords("traffic x"), "The traffic x");
  assert.equal(whoWords("player car"), "The player's car");
  assert.equal(clock(42.9), "42 s");
  assert.equal(clock(125), "2 min 5 s");
  assert.equal(factText("stuck", "traffic 7", { commit: "x", finding: { step: 1, time: 61, seconds: 20.5 } }), "Traffic car 7 was stuck for 20.50 s, 1 min 1 s into the night");
});

test("hash checks: a clip is only made when every compared hash matches", () => {
  const ok = [{ step: 1, page: "a", headless: "a" }];
  assert.ok(allMatch(ok));
  assert.equal(mismatchText("Before", ok), null);
  assert.ok(!allMatch([]));
  assert.match(mismatchText("After", [])!, /no state hash/);
  assert.match(mismatchText("After", [...ok, { step: 9, page: "b", headless: "c" }])!, /After: .* step 9 \(b vs c\)/);
});

test("ffmpeg: the two sides side by side, captions on top, the slow sign only while slow; film CPUs are two", () => {
  const args = clipArgs({ beforeFrames: "/b", afterFrames: "/a", overlay: "/o.png", slow: "/s.png", slowFrom: 2.5, slowTo: 8.6, out: "/c.mp4" });
  const graph = args[args.indexOf("-filter_complex") + 1]!;
  assert.match(graph, /hstack=inputs=2/);
  assert.match(graph, /between\(t,2\.500,8\.600\)/);
  assert.deepEqual(args.slice(args.indexOf("-threads"), args.indexOf("-threads") + 2), ["-threads", "2"]);
  assert.equal(args.at(-1), "/c.mp4");
  assert.equal(cpuList(30), "28,29");
  assert.equal(cpuList(1), "0");
});

function scratch(): string {
  const base = join(PROJECT_ROOT, "night/.tmp");
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, "film-"));
}

test("film settings: 10 minutes per bug unless the settings say otherwise", () => {
  assert.deepEqual(parseFilmSettings(undefined), DEFAULT_FILM);
  assert.equal(DEFAULT_FILM.minutesPerBug, 10);
  assert.deepEqual(parseFilmSettings({ minutesPerBug: 3 }), { crew: "browser", minutesPerBug: 3, quality: 2 });
  assert.equal(parseFilmSettings({ crew: "off" }).crew, "off");
  assert.throws(() => parseFilmSettings({ crew: "simple" }), /film.crew/);
  assert.throws(() => parseFilmSettings({ minutesPerBug: 0 }), /minutesPerBug/);
  assert.throws(() => parseFilmSettings({ quality: 1.5 }), /quality/);
});

test("browser choice: a software WebGL renderer means the SwiftShader fallback", () => {
  assert.ok(isSoftwareRenderer("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)"));
  assert.ok(isSoftwareRenderer("llvmpipe (LLVM 17.0.6, 256 bits)"));
  assert.ok(isSoftwareRenderer(""));
  assert.ok(!isSoftwareRenderer("ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 4090/PCIe/SSE2, OpenGL 4.5.0)"));
  assert.ok(GPU_ARGS.includes("--use-angle=gl-egl") && !GPU_ARGS.some((a) => a.includes("swiftshader")));
  assert.ok(SOFTWARE_ARGS.includes("--use-angle=swiftshader"));
});

test("film lock: a live film holds it, a crashed film's lock is taken over", () => {
  const dir = scratch();
  writeFileSync(lockFileOf(dir), "999999999\n"); // no such process: a crash left it
  const release = takeFilmLock(dir);
  assert.ok(release);
  assert.equal(readFileSync(lockFileOf(dir), "utf8").trim(), String(process.pid));
  release();
  assert.ok(!existsSync(lockFileOf(dir)));
  assert.ok(!isFilmProcess(process.pid), "the test runner is not a film command");
});

test("leftovers: processes naming the film scratch folder are found", async () => {
  const dir = scratch();
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)", join(dir, "film-work")], { stdio: "ignore" });
  try {
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(processesUsing(join(dir, "film-work")), [child.pid]);
  } finally {
    child.kill("SIGKILL");
  }
});

test("background films: film() returns at once, films run one at a time, and a stop kills the whole group", async () => {
  const dir = scratch();
  const stop = new AbortController();
  const started: string[] = [];
  const crew = browserFilmCrew({
    runDir: dir, gameDir: PROJECT_ROOT, stop: stop.signal,
    launch: (bug) => {
      started.push(bug);
      // A film that would take a minute, with a grandchild in its group.
      const script = "require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' }); setTimeout(() => {}, 60000)";
      return spawn(process.execPath, ["-e", script], { detached: true, stdio: "ignore" });
    },
  });
  const input = (bug: string) => ({ bug, bugDir: join(dir, "bugs", bug), recording: "r.json", before: "1df3b88", after: "a221545" });
  const t0 = Date.now();
  const r = await crew.film(input("B001"));
  await crew.film(input("B002"));
  assert.ok(Date.now() - t0 < 2000, "the bug loop does not wait for the film");
  assert.equal(r.filmed, false);
  assert.ok(existsSync(join(dir, "bugs/B001/film-plan.json")));
  assert.deepEqual(crew.pending(), ["B001", "B002"]);
  await new Promise((res) => setTimeout(res, 300));
  assert.deepEqual(started, ["B001"], "one film at a time");
  stop.abort();
  await crew.idle();
  assert.deepEqual(started, ["B001"], "after a stop no new film starts");
  assert.deepEqual(crew.pending(), []);
  const lines = readLog(join(dir, "run-log.jsonl")).entries.filter((e) => e.step === "film");
  const failed = lines.find((e) => e.result === "failed");
  assert.equal(failed?.data?.reason, "the night stopped");
  const pid = lines.find((e) => e.result === "started")!.data!.pid as number;
  await new Promise((res) => setTimeout(res, 200));
  assert.throws(() => process.kill(-pid, 0), "no process of the film's group is left");
});

const line = (step: string, result: string, bug: string | undefined, data: Record<string, unknown>): LogEntry => ({ time: "", pid: 1, step, result, ...(bug ? { bug } : {}), data });

test("clearer example: same key, a longer finding, not later than 60 s, longest first, each recording once", () => {
  const find = (key: string, recording: string, findingSeconds: number, time: number) => line("find", "again", "B001", { key, recording, findingSeconds, time });
  const entries = [
    find("k", "a.json", 0.5, 30), find("k", "b.json", 2, 20), find("k", "late.json", 9, 61), find("other", "c.json", 9, 5),
    find("k", "short.json", 0.2, 5), find("k", "b.json", 3, 10), find("k", "d.json", 1, 59),
  ];
  assert.deepEqual(clearerExamples(entries, "k", 0.25).map((e) => e.recording), ["b.json", "d.json", "a.json"]);
  assert.deepEqual(clearerExamples(entries, "k", 5), []);
});

test("title card source: the Fixer's words come from its last finished run of the bug", () => {
  const entries = [
    line("fix", "done", "B001", { changed: "first try" }), line("fix", "failed", "B001", { changed: "broken" }),
    line("fix", "done", "B002", { changed: "other bug" }), line("fix", "done", "B001", { changed: "clamp the step" }),
  ];
  assert.equal(fixerChange(entries, "B001"), "clamp the step");
  assert.equal(fixerChange(entries, "B003"), undefined);
});

test("canvas pictures: only a JPEG data URL gives bytes", () => {
  assert.deepEqual(jpegOf("data:image/jpeg;base64,AAEC"), Buffer.from([0, 1, 2]));
  assert.equal(jpegOf("data:image/jpeg;base64,"), null);
  assert.equal(jpegOf("data:image/png;base64,AAEC"), null);
  assert.equal(jpegOf(null), null);
});

/** A run folder with film plans for these bugs. */
function plannedRun(bugs: string[]): string {
  const dir = scratch();
  for (const b of bugs) {
    mkdirSync(join(dir, "bugs", b), { recursive: true });
    writeFileSync(join(dir, "bugs", b, "film-plan.json"), "{}\n");
  }
  mkdirSync(join(dir, "bugs", "notes"), { recursive: true });
  return dir;
}

test("after a restart: films asked for and not made are made again, a few times at most", () => {
  const dir = plannedRun(["B003", "B001", "B002", "B004", "B001r2"]);
  const clip = join(dir, "bugs/B002/film/B002-clip.mp4");
  mkdirSync(join(dir, "bugs/B002/film"), { recursive: true });
  writeFileSync(clip, "");
  appendLog(join(dir, "run-log.jsonl"), { step: "film", result: "made", bug: "B002", data: { name: "B002", clip, title: clip } });
  const entries = [
    ...[1, 2, 3].map(() => line("film", "started", "B003", { name: "B003" })),
    line("film", "not-made", "B004", { name: "B004" }),
    line("film", "started", "B001", { name: "B001" }), line("film", "failed", "B001", { name: "B001", reason: "the night stopped" }),
  ];
  assert.deepEqual(plannedFilms(dir), ["B001", "B001r2", "B002", "B003", "B004"]);
  assert.deepEqual(filmsToRedo(dir, entries), ["B001", "B001r2"]);
  assert.equal(MAX_FILM_STARTS, 3);
});

test("night films: \"off\" and missing tools only write the plan and start no browser; \"browser\" films beside the loop", async () => {
  const dir = plannedRun(["B001"]);
  const log = join(dir, "run-log.jsonl");
  const stop = new AbortController();
  const base = { runDir: dir, gameDir: dir, log, stop: stop.signal };
  const launched: string[] = [];
  const launch = (bug: string) => {
    launched.push(bug);
    return spawn(process.execPath, ["-e", "process.exit(0)"], { detached: true, stdio: "ignore" });
  };
  const off = nightFilms({ ...base, film: { ...DEFAULT_FILM, crew: "off" }, toolsMissing: () => assert.fail("not asked when off"), launch });
  assert.equal(off.background, null);
  const missing = nightFilms({ ...base, film: DEFAULT_FILM, toolsMissing: () => "chromium is not installed", launch });
  assert.equal(missing.background, null);
  assert.equal(readLog(log).entries.find((e) => e.result === "skipped")?.data?.reason, "chromium is not installed");
  const real = nightFilms({ ...base, film: DEFAULT_FILM, toolsMissing: () => null, launch });
  assert.deepEqual(redoFilms(real, dir, []), ["B001"]);
  real.background!.again("B001"); // asked for by its own step as well: filmed once
  await finishFilms(real, dir, log, true);
  assert.deepEqual(launched, ["B001"]);
  assert.ok(!existsSync(join(dir, "film.mp4")), "no clips were made, so nothing is joined");
});

// --- One full clip in a real browser: skipped when Chromium (or the game) is missing. ---

const GAME = join(PROJECT_ROOT, "night/game");
const BEFORE = "1df3b88";
const AFTER = BEFORE; // the same version twice: a fix's commit exists only where that night ran
const noBrowser = !existsSync("/usr/bin/chromium") || !existsSync("/usr/bin/ffmpeg") || !existsSync(join(GAME, "node_modules/playwright")) || !existsSync(join(GAME, "src/sim/game.ts"));

/** A fresh short recording on the old version: seed 4, night 1, on-foot, up to a little after the person is inside a building. */
async function shortRecording(dir: string): Promise<string> {
  const { addWorktree, removeWorktree } = await import("../src/film/worktrees.ts");
  const { loadGame } = await import("../src/game/loader.ts");
  const { searchVariants } = await import("../src/run/search.ts");
  const { truncate } = await import("../src/record/recording.ts");
  const checkout = addWorktree(GAME, join(dir, "work"), "old", BEFORE);
  try {
    const found = searchVariants(await loadGame(checkout), { seed: 4, night: 1, style: "on-foot", variant: 0, tries: 400, want: "inside-building:person" });
    assert.ok(found, "no seed 4, night 1 on-foot recording with a person inside a building");
    const f = found.result.findings.find((x) => x.rule === "inside-building" && x.who === "person")!;
    const file = join(dir, "s4-n1-on-foot.json");
    writeFileSync(file, JSON.stringify(truncate(found.result.recording, f.step + Math.round(f.seconds * 60) + 60)));
    return file;
  } finally {
    removeWorktree(GAME, checkout);
  }
}

/** Whether Chromium draws WebGL on a GPU here; filming the whole run-up in software takes too long for a test. */
async function gpuDrawing(dir: string): Promise<boolean> {
  const { launchBrowser } = await import("../src/film/browser.ts");
  const l = await launchBrowser(join(GAME, "node_modules"), join(dir, "probe"));
  await l.browser.close();
  return l.drawing === "gpu";
}

test("one full clip: the page replays the presses with matching hashes and a clip is made", { skip: noBrowser && "Chromium, ffmpeg or the game is missing", timeout: 1_800_000 }, async (t) => {
  const dir = scratch();
  if (!(await gpuDrawing(dir))) return t.skip("Chromium has no GPU drawing here (software only)");
  const { makeClip } = await import("../src/film/clip.ts");
  const { recordingClipJob } = await import("../src/film/bugJob.ts");
  // The run log and clip go to a scratch run folder.
  const job = recordingClipJob({ runDir: dir, gameDir: GAME, quality: 2, maxSeconds: 1500 }, await shortRecording(dir), BEFORE, AFTER, "test-clip");
  const o = await makeClip(job);
  assert.ok(o.made, o.reason);
  assert.equal(o.drawing, "gpu");
  assert.ok(o.checks.length >= 3 && o.checks.every((c) => c.page === c.headless));
  assert.ok(existsSync(o.clip!) && (o.seconds ?? 0) > 4);
  assert.ok(!existsSync(job.workDir), "the scratch folder is gone");
  assert.deepEqual(processesUsing(job.workDir), [], "no vite or Chromium is left");
});
