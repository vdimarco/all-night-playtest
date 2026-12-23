import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Example, better } from "../src/bugs/examples.ts";
import { type BugPayload, BugQueue, type Found } from "../src/bugs/queue.ts";
import { compute } from "../src/compute/pool.ts";
import { appendLog, readLog, startHeartbeat } from "../src/log/runLog.ts";
import { saveState } from "../src/night/bugState.ts";
import { BugLoop } from "../src/night/bugLoop.ts";
import type { NightContext } from "../src/night/bugSteps.ts";
import { runFiles } from "../src/night/files.ts";
import { runFixer, statusOf, tirionArgs, unavailableWait } from "../src/night/fixer.ts";
import { HeldLease } from "../src/night/lease.ts";
import { Players } from "../src/night/players.ts";
import { logCrash } from "../src/night/runNight.ts";
import { openNight } from "../src/night/tally.ts";
import type { BugWorkflows } from "../src/night/workflow.ts";
import { FORMAT_VERSION, type InputRun, MATHS_VERSION, type Recording, expandInputs } from "../src/record/recording.ts";
import type { Finding } from "../src/rules/types.ts";
import { PROJECT_ROOT } from "../src/safety/paths.ts";
import { commonSteps } from "../src/shrink/checkpoints.ts";
import { shrink, stepsBetween } from "../src/shrink/shrink.ts";
import { deepCopy } from "../src/shrink/snapshot.ts";

const FAKE = join(PROJECT_ROOT, "test/fixtures/fake-tirion.ts");

function scratch(): string {
  const base = join(PROJECT_ROOT, "night/.tmp");
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, "robust-"));
}

const finding = (over: Partial<Finding> = {}): Finding => ({
  rule: "inside-building", step: 100, time: 1.67, seconds: 0.25, who: "person", position: { x: 20, z: 0 }, detail: "fake", ...over,
});

const found = (): Found => ({
  recording: "night/recordings/x.json", finding: finding(), gameCommit: "1df3b88",
  situation: { thing: "person", before: "got-out", spot: "building-edge" }, seed: 1, night: 1, style: "random", steps: 900,
});

test("1: a shrink of several seconds runs in a worker thread, and the heartbeat shows no gap", async () => {
  const log = join(scratch(), "run-log.jsonl");
  const stop = startHeartbeat(log, () => ({}), 200);
  const t0 = Date.now();
  await compute({ kind: "sleep", ms: 3000 }); // busy for 3 s, as a shrink is
  stop();
  const beats = readLog(log).entries.filter((e) => e.step === "heartbeat").map((e) => Date.parse(e.time));
  const times = [t0, ...beats, Date.now()];
  const gaps = times.slice(1).map((t, k) => t - times[k]!);
  assert.ok(beats.length >= 12, `${beats.length} heartbeats in 3 s`);
  assert.ok(Math.max(...gaps) < 600, `longest gap ${Math.max(...gaps)} ms`);
});

test("2: the example with the earliest finding is chosen, then the clearest", () => {
  const ex = (time: number, strength: number, steps: number): Example => ({ key: "k", recording: "r", seed: 1, night: 1, style: "s", steps, strength, time, x: 0, z: 0 });
  assert.ok(better(ex(30, 0.3, 54000), ex(300, 1.2, 1000)), "earlier wins over clearer");
  assert.ok(better(ex(30, 0.5, 54000), ex(30, 0.3, 100)), "same time: clearer wins");
  assert.ok(better(ex(30, 0.3, 100), ex(30, 0.3, 200)), "then shorter");
});

/** A fake game: a person walks along x at `throttle` metres a step; reaching x = 20 is the bug. */
function walk(rec: Recording): Finding[] {
  let x = 0;
  let step = 0;
  for (const input of expandInputs(rec.inputs)) {
    step++;
    x += input.throttle;
    if (x >= 20) return [finding({ step, time: step * rec.dt })];
  }
  return [];
}

const recOf = (inputs: InputRun[]): Recording => ({
  format: FORMAT_VERSION, maths: MATHS_VERSION, gameCommit: "fake", seed: 1, night: 1, jobIndex: 0, dt: 1 / 60, style: { name: "fake", settings: {} as Recording["style"]["settings"] },
  steps: inputs.reduce((s, r) => s + r[0], 0), inputs,
});

test("2: a long recording is cut right after the finding, then the largest stretches go first", () => {
  // 15 minutes of play; the bug comes after 40 s of standing still and 20 steps of walking.
  const long = recOf([[2400, 0, 0.3, 0, 0, 0], [20, 1, 0, 0, 0, 0], [51580, 0.5, 0, 0, 0, 0]]);
  const [want] = walk(long);
  let replays = 0;
  const r = shrink(long, want!, (x) => (replays++, walk(x)), { maxReplays: 3000, maxSeconds: 30 });
  assert.equal(r.stoppedBy, "done");
  assert.ok(r.stepsAfter <= 40, `${r.stepsBefore} -> ${r.stepsAfter} steps`);
  assert.ok(replays < 200, `${replays} replays`);
  assert.deepEqual(stepsBetween([[10, 1, 0, 0, 0, 0], [10, 0, 1, 0, 0, 0]], 5, 15), [[5, 1, 0, 0, 0, 0], [5, 0, 1, 0, 0, 0]]);
  assert.equal(commonSteps([[10, 1, 0, 0, 0, 0], [5, 0, 0, 0, 0, 0]], [[4, 1, 0, 0, 0, 0], [6, 1, 0, 0, 0, 0], [2, 0, 1, 0, 0, 0]]), 10);
});

test("2: a saved game state is a deep copy that keeps classes, sharing and cycles", () => {
  class Car {
    pos = { x: 1, z: 2 };
    speed(): number {
      return Math.hypot(this.pos.x, this.pos.z);
    }
  }
  const car = new Car();
  const game: { a: Car; b: Car; self?: unknown; seen: Map<string, number> } = { a: car, b: car, seen: new Map([["k", 1]]) };
  game.self = game;
  const copy = deepCopy(game);
  copy.a.pos.x = 9;
  assert.equal(car.pos.x, 1, "the copy is deep");
  assert.equal(copy.b.pos.x, 9, "shared references stay shared");
  assert.equal(copy.self, copy);
  assert.ok(copy.a instanceof Car && copy.a.speed() > 9);
  assert.equal(copy.seen.get("k"), 1);
  assert.throws(() => deepCopy({ p: Promise.resolve() }), /cannot copy/);
});

test("3: a lease that ran out is taken back while the bug is ours, and the committed bug is still completed", () => {
  const dir = scratch();
  let now = 1_000_000;
  const queue = new BugQueue({ filePath: join(dir, "queue.jsonl"), logPath: join(dir, "run-log.jsonl"), leaseMs: 1000, now: () => now });
  queue.report(found());
  const taken = queue.take()!;
  const lines: string[] = [];
  const lease = new HeldLease(queue, taken, (result) => lines.push(result));
  now += 500;
  lease.renew();
  now += 900;
  lease.renew(); // still ours: renewed, not expired
  assert.equal(queue.stateOf(taken.item.idempotencyKey), "leased");
  now += 5000; // blocked past the lease
  assert.ok(lease.settle((id) => queue.complete(id, { outcome: "committed", commit: "abc1234" })));
  assert.deepEqual(lines, ["retaken"]);
  assert.equal(queue.stateOf(taken.item.idempotencyKey), "done");
  assert.ok(lease.settle((id) => queue.complete(id, {})), "completing again after it is done is a no-op, never an error");
  queue.close();
});

function loopSetup() {
  const dir = scratch();
  const files = runFiles(dir);
  mkdirSync(files.bugs, { recursive: true });
  const queue = new BugQueue({ filePath: files.queue, logPath: files.log });
  queue.report(found());
  let runs = 0;
  const flows = {
    unfinished: async () => false,
    nextStep: async () => null,
    run: async () => {
      runs++;
      throw new Error(`replay worker died (${runs})`);
    },
  } as unknown as BugWorkflows;
  const settings = { bugPollSeconds: 1, fixer: { runsPerNight: 25, retryWaitSeconds: 0 } };
  const ctx = { settings, files, night: { startIndex: 0, date: "2026-12-22", endsAt: "" } } as unknown as NightContext;
  return { files, queue, flows, ctx, runs: () => runs };
}

test("4: an error in one bug is logged with its message; after two the bug is put aside and the loop goes on", async () => {
  const s = loopSetup();
  const loop = new BugLoop(s.ctx, s.queue, s.flows);
  loop.errorRetryMs = 1;
  const end = await loop.run(Date.now() + 30_000, new AbortController().signal, () => true);
  assert.equal(end, "nothing-left");
  assert.equal(s.runs(), 2);
  const lines = readLog(s.files.log).entries.filter((e) => e.step === "bug");
  assert.deepEqual(lines.map((e) => e.result), ["begin", "error", "begin", "error", "set-aside"]);
  assert.match(String(lines[1]!.data?.error), /replay worker died \(1\)/);
  s.queue.close();
});

test("3: the outcome line is written before the job is done; a kill in between completes the job later with one line", async () => {
  const s = loopSetup();
  const job = s.queue.jobs()[0]!;
  const bug = s.queue.numberOf(job.idempotencyKey);
  saveState(s.files, { bug, key: job.idempotencyKey, payload: job.payload as unknown as BugPayload, outcome: "committed", commit: "abc1234" });
  const flows = { unfinished: async () => false, nextStep: async () => null, run: async () => ({ status: "succeeded", steps: [] }) } as unknown as BugWorkflows;
  const ctx = { ...s.ctx, repo: { worktreesUnder: () => [] } } as unknown as NightContext;
  const outcomeLines = () => readLog(s.files.log).entries.filter((e) => e.step === "bug" && e.bug === bug && e.result === "committed");
  const complete = s.queue.complete.bind(s.queue);
  let linesWhenDone = -1;
  s.queue.complete = (...a: Parameters<typeof complete>) => {
    linesWhenDone = outcomeLines().length;
    complete(...a);
  };
  // The night before was killed after the outcome line and before the queue said done.
  appendLog(s.files.log, { step: "bug", result: "committed", bug, data: { commit: "abc1234" } });
  await new BugLoop(ctx, s.queue, flows).run(Date.now() + 30_000, new AbortController().signal, () => true);
  assert.equal(linesWhenDone, 1, "the line is there when the job is completed");
  assert.equal(outcomeLines().length, 1, "and it is not written twice");
  assert.equal(s.queue.stateOf(job.idempotencyKey), "done");

  // A first finish: the line goes in before the queue says done.
  const t = loopSetup();
  const tjob = t.queue.jobs()[0]!;
  const tbug = t.queue.numberOf(tjob.idempotencyKey);
  saveState(t.files, { bug: tbug, key: tjob.idempotencyKey, payload: tjob.payload as unknown as BugPayload, outcome: "not-a-bug" });
  const tcomplete = t.queue.complete.bind(t.queue);
  let seen = -1;
  t.queue.complete = (...a: Parameters<typeof tcomplete>) => {
    seen = readLog(t.files.log).entries.filter((e) => e.step === "bug" && e.result === "not-a-bug").length;
    tcomplete(...a);
  };
  await new BugLoop({ ...ctx, files: t.files } as NightContext, t.queue, flows).run(Date.now() + 30_000, new AbortController().signal, () => true);
  assert.equal(seen, 1);
  s.queue.close();
  t.queue.close();
});

test("4: a batch of nights that fails is logged and skipped; the Players go on", async () => {
  const dir = scratch();
  const files = runFiles(dir);
  const queue = new BugQueue({ filePath: files.queue, logPath: files.log });
  const settings = { workers: 1, batch: 1, firstSeed: 1, nights: [1], styles: ["careful"], maxNights: 3 };
  const p = new Players({ settings, files, gameDir: dir, queue, start: 0 });
  p.errorWaitMs = 0;
  let calls = 0;
  p.playBatchFn = async (tasks) => {
    calls++;
    if (calls === 1) throw new Error("worker ran out of memory");
    p.played += tasks.length;
  };
  await p.run(Date.now() + 10_000, new AbortController().signal);
  assert.equal(calls, 3);
  assert.equal(p.played, 3);
  assert.ok(p.done);
  const err = readLog(files.log).entries.find((e) => e.result === "error");
  assert.match(String(err?.data?.error), /out of memory/);
  queue.close();
});

test("4: a crash writes \"night crashed\" with its message to the run log", () => {
  const dir = scratch();
  const settingsFile = join(dir, "settings.json");
  const good = JSON.parse(readFileSync(join(PROJECT_ROOT, "night.settings.json"), "utf8")) as Record<string, unknown>;
  writeFileSync(settingsFile, JSON.stringify({ ...good, runDir: join(dir, "run") }));
  const log = logCrash(settingsFile, new Error("no game checkout at night/game"));
  assert.equal(log, join(dir, "run/run-log.jsonl"));
  const last = readLog(log!).entries.at(-1)!;
  assert.deepEqual([last.step, last.result, last.data?.error], ["night", "crashed", "no game checkout at night/game"]);
});

test("5: a night stop by signal leaves the night open; time over and nothing left close it", () => {
  const start = { time: "", pid: 1, step: "night", result: "start", data: { date: "2026-12-22", endsAt: "2026-12-22T09:00:00.000Z" } };
  const at = new Date("2026-12-22T02:00:00.000Z");
  const stop = (reason: string) => [start, { time: "", pid: 1, step: "night", result: "stop", data: { reason } }];
  assert.ok(openNight(stop("signal"), at));
  assert.equal(openNight(stop("time-over"), at), null);
  assert.equal(openNight(stop("nothing-left"), at), null);
});

test("6: a result whose error speaks of the provider is unavailable; the wait depends on why", () => {
  const s = { retryWaitSeconds: 600, connectionRetrySeconds: 60 };
  assert.equal(statusOf(1, "completed", "provider stream failed: Claude Code stopped before it answered"), "unavailable");
  for (const e of ["connection reset", "usage limit reached", "rate limit", "overloaded"]) assert.equal(statusOf(1, "completed", e), "unavailable", e);
  assert.equal(statusOf(1, "completed", "tests failed"), "failed");
  assert.equal(statusOf(0, "completed", "provider stream failed"), "done", "a run that exited 0 finished");
  assert.equal(unavailableWait("provider stream failed", s), 60);
  assert.equal(unavailableWait("usage limit reached", s), 600);
  assert.equal(unavailableWait(null, s), 600);
  const args = tirionArgs("/w", "/p.md", 870, "sess_abc");
  assert.deepEqual(args.slice(-5), ["--resume", "sess_abc", "--no-resume-picker", "--prompt", "@/p.md"]);
  assert.throws(() => tirionArgs("/w", "/p.md", 870, "../x;rm"), /session id/);
});

test("6: a dropped connection after the fix is unavailable with a 60 s wait, and the session resumes with --resume", async () => {
  const dir = scratch();
  const worktree = join(dir, "wt");
  mkdirSync(worktree);
  writeFileSync(join(worktree, "a.txt"), "x\n");
  const promptFile = join(dir, "prompt.md");
  writeFileSync(promptFile, "Rule: test\n");
  const envFile = join(dir, "env.jsonl");
  const plan = join(dir, "plan.json");
  writeFileSync(plan, JSON.stringify({ script: ["drop", "fix"], countFile: join(dir, "c.txt"), envFile, edit: { file: "a.txt", search: "x", replace: "y" }, test: { file: "test/t.test.ts", content: "t" } }));
  const settings = { program: "node" as const, args: [FAKE, "--plan", plan], model: "m", runsPerNight: 25, minutesPerRun: 1, attemptsPerBug: 2, retryWaitSeconds: 600, connectionRetrySeconds: 60 };
  const first = await runFixer({ bug: "B001", worktree, promptFile, settings });
  assert.deepEqual([first.status, first.exitCode, first.waitSeconds], ["unavailable", 1, 60]);
  assert.match(first.error ?? "", /provider stream failed/);
  const again = await runFixer({ bug: "B001", worktree, promptFile, settings, resume: first.sessionId! });
  assert.equal(again.status, "done");
  assert.equal(again.sessionId, "fake-1");
  const runs = readFileSync(envFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { resume: string | null });
  assert.deepEqual(runs.map((r) => r.resume), [null, "fake-1"]);
  assert.equal(readFileSync(join(worktree, "a.txt"), "utf8"), "y\n");
});
