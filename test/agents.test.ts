import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { AgentWorkflowRunOutput } from "@future-agi/omega-core";
import { BugQueue, type Found } from "../src/bugs/queue.ts";
import { type LogEntry, appendLog, readLog } from "../src/log/runLog.ts";
import { loadGame } from "../src/game/loader.ts";
import { BugLoop } from "../src/night/bugLoop.ts";
import { type NightContext, StepBlockedError, refereeStep } from "../src/night/bugSteps.ts";
import { readState, saveState } from "../src/night/bugState.ts";
import { runFiles } from "../src/night/files.ts";
import { type Referee, RefereeOffSchemaError, RefereeUnavailableError } from "../src/night/steps/referee.ts";
import type { BugWorkflows } from "../src/night/workflow.ts";
import { styleByName } from "../src/players/settings.ts";
import { type Spawner, claudeArgs, claudeProvider } from "../src/referee/claudeProvider.ts";
import { agentsCheck } from "../src/referee/check.ts";
import { agentReferee } from "../src/referee/referee.ts";
import { failsInARow, retryAfter } from "../src/referee/retry.ts";
import { notCheckedSection, rejectedSection } from "../src/report/gaps.ts";
import { nightsSection } from "../src/report/counts.ts";
import { Players, perStyle } from "../src/night/players.ts";
import { nightsByStyle } from "../src/night/styleNights.ts";
import { bugRow } from "../src/report/bugs.ts";
import type { Finding } from "../src/rules/types.ts";
import { playNight } from "../src/run/night.ts";
import { PROJECT_ROOT } from "../src/safety/paths.ts";

function scratch(): string {
  const base = join(PROJECT_ROOT, "night/.tmp");
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, "agents-"));
}

const FINDING: Finding = { rule: "inside-building", step: 30, time: 0.5, seconds: 0.25, who: "person", position: { x: 20, z: 0 }, detail: "fake" };
const SITUATION = { thing: "person", before: "got-out", spot: "building-edge" } as const;
const INPUT = { bug: "B001", seed: 1, night: 1, style: "careful", finding: FINDING, situation: SITUATION, code: "code", map: "map" };

const reply = (o: Record<string, unknown>, code = 0, stderr = ""): Awaited<ReturnType<Spawner>> =>
  ({ code, stdout: JSON.stringify({ type: "result", ...o }), stderr, timedOut: false });

/** A claude provider on a fake program: records each call and answers from a list. */
function fakeClaude(outs: Awaited<ReturnType<Spawner>>[]) {
  const calls: Parameters<Spawner>[] = [];
  const spawner: Spawner = async (...a) => {
    calls.push(a);
    return outs.length > 1 ? outs.shift()! : outs[0]!;
  };
  return { calls, provider: claudeProvider({ scratch: "night/.tmp/agent-scratch-test", program: "/bin/true", spawner, model: "m" }) };
}

test("1: claude starts clean: the system text goes in --system-prompt, the rest on stdin", async () => {
  const { calls, provider } = fakeClaude([reply({ is_error: false, result: '{"verdict":"bug","reason":"r"}' })]);
  assert.equal((await agentReferee(provider).decide(INPUT)).verdict, "bug");
  const [, args, o] = calls[0]!;
  const system = args[args.indexOf("--system-prompt") + 1]!;
  assert.deepEqual(args, ["-p", "--safe-mode", "--strict-mcp-config", "--no-session-persistence", "--system-prompt", system, "--output-format", "json", "--tools", "", "--model", "m"]);
  assert.deepEqual(claudeArgs("x", "s"), ["-p", "--safe-mode", "--strict-mcp-config", "--no-session-persistence", "--system-prompt", "s", "--output-format", "json", "--tools", "", "--model", "x"]);
  assert.match(system, /You are the Referee/);
  assert.doesNotMatch(o.stdin, /You are the Referee/);
  assert.match(o.stdin, /^<data>/, "the user text alone, without a role label");
});

test("1: a failed call throws with claude's own error text, not Omega's size estimate", async () => {
  const tooLong = fakeClaude([reply({ is_error: true, result: "Prompt is too long" }, 1)]);
  await assert.rejects(agentReferee(tooLong.provider).decide(INPUT), (e: Error) => {
    assert.ok(e instanceof RefereeUnavailableError);
    assert.match(e.message, /claude failed \(exit 1\): Prompt is too long/);
    assert.doesNotMatch(e.message, /estimated tokens/);
    return true;
  });
  const noJson = fakeClaude([{ code: 1, stdout: "", stderr: "error: unknown option '--safe-mode'\n", timedOut: false }]);
  await assert.rejects(agentReferee(noJson.provider).decide(INPUT), /unknown option '--safe-mode'/);
  assert.deepEqual(await agentsCheck(tooLong.provider), { ok: false, error: "claude failed (exit 1): Prompt is too long" });
  assert.deepEqual(await agentsCheck(fakeClaude([reply({ is_error: false, result: "ok" })]).provider), { ok: true });
});

test("2: a failed call waits 60 s; after three in a row for any bugs, 10 minutes, said in the log", () => {
  const line = (bug: string, result: string): LogEntry => ({ time: "", pid: 1, step: "referee", result, bug });
  const log = [line("B001", "unavailable"), line("B002", "unavailable"), { time: "", pid: 1, step: "fix", result: "start" }, line("B003", "unavailable")];
  assert.equal(failsInARow(log, "referee"), 3);
  assert.equal(failsInARow([...log, line("B004", "bug")], "referee"), 0, "a real answer ends the run");
  assert.deepEqual(retryAfter(1), { waitSeconds: 60 });
  assert.deepEqual(retryAfter(2), { waitSeconds: 60 });
  assert.equal(retryAfter(3).waitSeconds, 600);
  assert.match(retryAfter(3).note!, /3 failed calls in a row: waiting 10 minutes between tries/);
});

const GAME = resolve(import.meta.dirname, "../night/game");

async function refereeSetup(referee: Referee) {
  const dir = scratch();
  const files = runFiles(dir);
  mkdirSync(files.bugs, { recursive: true });
  const played = playNight(await loadGame(GAME), { seed: 2, night: 1, style: styleByName("careful") });
  const recording = join(dir, "rec.json");
  writeFileSync(recording, `${JSON.stringify(played.recording)}\n`);
  const found: Found = { recording, finding: FINDING, gameCommit: "x", situation: SITUATION, seed: 2, night: 1, style: "careful", steps: played.recording.steps };
  const queue = new BugQueue({ filePath: files.queue, logPath: files.log });
  queue.report(found);
  const settings = { bugPollSeconds: 1, fixer: { runsPerNight: 25, retryWaitSeconds: 600, attemptsPerBug: 2 } };
  const ctx = { settings, files, repo: { dir: GAME }, referee, night: { startIndex: 0, date: "2026-12-22", endsAt: "" } } as unknown as NightContext;
  // The workflow, cut to its Referee step: a blocked step fails the run, as in BugWorkflows.
  let runs = 0;
  const flows = {
    unfinished: async () => false,
    nextStep: async () => null,
    run: async (bug: string): Promise<AgentWorkflowRunOutput> => {
      runs++;
      try {
        await refereeStep(ctx, bug);
        return { status: "succeeded", steps: [] } as unknown as AgentWorkflowRunOutput;
      } catch (e) {
        if (!(e instanceof StepBlockedError)) throw e;
        return { status: "failed", steps: [{ status: "failed", nodeId: "referee", error: e.message }] } as unknown as AgentWorkflowRunOutput;
      }
    },
  } as unknown as BugWorkflows;
  return { files, queue, ctx, flows, runs: () => runs };
}

/** One turn of the bug loop: it is stopped during the wait that follows. */
async function oneTurn(loop: BugLoop): Promise<void> {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 300);
  await loop.run(Date.now() + 60_000, stop.signal);
}

const down: Referee = { decide: async () => { throw new RefereeUnavailableError("claude failed (exit 1): Prompt is too long"); } };

test("2: a Referee that could not answer is no verdict: logged, put back without using an attempt, tried after 60 s", { skip: !existsSync(join(GAME, "src/sim/game.ts")) }, async () => {
  const s = await refereeSetup(down);
  const t0 = Date.now();
  await oneTurn(new BugLoop(s.ctx, s.queue, s.flows));
  const lines = readLog(s.files.log).entries.filter((e) => e.bug === "B001" && e.step !== "find");
  assert.deepEqual(lines.map((e) => `${e.step} ${e.result}`), ["bug begin", "referee unavailable", "bug requeued"]);
  assert.equal(lines[1]!.data?.reason, "referee unavailable");
  assert.match(String(lines[1]!.data?.error), /Prompt is too long/);
  assert.equal(lines[1]!.data?.waitSeconds, 60);
  assert.deepEqual(lines[2]!.data, { why: "referee unavailable", waitSeconds: 60 });
  const job = s.queue.jobs()[0]!;
  assert.equal(job.state, "queued", "back in the queue, not closed");
  assert.ok((job.notBefore ?? 0) >= t0 + 59_000, "not taken again for a minute");
  assert.equal(readState(s.files, "B001")?.outcome, undefined, "not closed as needs V");
  s.queue.close();
});

test("2: the third failed call in a row waits 10 minutes; only a real answer closes the bug", { skip: !existsSync(join(GAME, "src/sim/game.ts")) }, async () => {
  const s = await refereeSetup(down);
  for (const bug of ["B007", "B003"]) appendLog(s.files.log, { step: "referee", result: "unavailable", bug, data: { error: "x" } });
  await oneTurn(new BugLoop(s.ctx, s.queue, s.flows));
  const failed = readLog(s.files.log).entries.findLast((e) => e.step === "referee")!;
  assert.equal(failed.data?.inARow, 3);
  assert.equal(failed.data?.waitSeconds, 600);
  assert.match(String(failed.data?.note), /waiting 10 minutes between tries/);
  assert.equal(readLog(s.files.log).entries.filter((e) => e.step === "bug" && (e.result === "error" || e.result === "set-aside")).length, 0, "no error toward setting it aside");

  // The Referee is back: "needs V" is a real answer and closes the bug.
  s.ctx.referee = { decide: async () => ({ verdict: "needs V", reason: "a person must look" }) };
  const state = readState(s.files, "B001")!;
  saveState(s.files, { ...state, blocked: null });
  const out = await refereeStep(s.ctx, "B001");
  assert.deepEqual(out, { bug: "B001", next: "stop", outcome: "needs-v" });
  assert.equal(readState(s.files, "B001")?.outcome, "needs-v");
  s.queue.close();
});

test("2: answers off the schema twice are no verdict: put back like a failed call, and only the third time needs V", { skip: !existsSync(join(GAME, "src/sim/game.ts")) }, async () => {
  const offSchema: Referee = { decide: async () => { throw new RefereeOffSchemaError(["it is a bug", "x".repeat(300)]); } };
  const s = await refereeSetup(offSchema);
  await oneTurn(new BugLoop(s.ctx, s.queue, s.flows));
  assert.equal(s.queue.jobs()[0]!.state, "queued", "put back in the queue");
  for (const tries of [1, 2]) {
    if (tries > 1) await assert.rejects(refereeStep(s.ctx, "B001"), StepBlockedError);
    const line = readLog(s.files.log).entries.findLast((e) => e.step === "referee")!;
    assert.equal(line.result, "unavailable");
    assert.equal(line.data?.reason, "referee answer off the schema");
    assert.deepEqual(line.data?.answers, ["it is a bug", "x".repeat(300)], "the answers' start is logged as data");
    assert.equal(line.data?.tries, tries);
    assert.equal(line.data?.waitSeconds, 60, "waits like a failed call");
    const state = readState(s.files, "B001")!;
    assert.equal(state.outcome, undefined, "not closed");
    saveState(s.files, { ...state, blocked: null });
  }
  // Another bug's misses do not count toward this one.
  appendLog(s.files.log, { step: "referee", result: "unavailable", bug: "B009", data: { reason: "referee answer off the schema" } });
  const out = await refereeStep(s.ctx, "B001");
  assert.deepEqual(out, { bug: "B001", next: "stop", outcome: "needs-v" });
  const last = readLog(s.files.log).entries.findLast((e) => e.step === "referee")!;
  assert.equal(last.result, "needs V");
  assert.match(String(last.data?.reason), /did not match the schema in 3 tries/);
  assert.equal(readState(s.files, "B001")?.outcome, "needs-v");
  s.queue.close();
});

test("4: the Players log nights per style once, as perStyle, and the Coach and the report read it", async () => {
  const dir = scratch();
  const files = runFiles(dir);
  const queue = new BugQueue({ filePath: files.queue, logPath: files.log });
  const p = new Players({ settings: { workers: 1, batch: 3, firstSeed: 1, nights: [1], styles: ["careful", "clumsy"], maxNights: 3 }, files, gameDir: dir, queue, start: 0 });
  p.playBatchFn = async () => { throw new Error("batch broke"); };
  p.errorWaitMs = 1;
  await p.run(Date.now() + 10_000, new AbortController().signal);
  const err = readLog(files.log).entries.find((e) => e.step === "play" && e.result === "error")!;
  assert.deepEqual(err.data?.perStyle, { careful: 2, clumsy: 1 });
  assert.equal(err.data?.styles, undefined, "no second count");
  assert.deepEqual(perStyle([{ seed: 1, night: 1, style: "a" }, { seed: 1, night: 1, style: "a" }]), { a: 2 });
  const batch: LogEntry = { time: "", pid: 1, step: "play", result: "batch", data: { from: 0, next: 5, nights: 5, perStyle: { careful: 1, clumsy: 4 } } };
  assert.deepEqual([...nightsByStyle([batch], ["careful", "clumsy"])], [["careful", 1], ["clumsy", 4]], "the Coach reads perStyle");
  assert.match(nightsSection([batch]).join("\n"), /- clumsy: 4/, "the report reads perStyle");
  queue.close();
});

test("2: the report counts failed Referee calls under Not checked, not as a verdict", () => {
  const e = (result: string, bug: string, data: Record<string, unknown>): LogEntry => ({ time: "", pid: 1, step: "referee", result, bug, data });
  const log = [
    e("unavailable", "B001", { reason: "referee unavailable", error: "claude failed (exit 1): Prompt is too long" }),
    e("unavailable", "B001", { reason: "referee unavailable", error: "claude ran past its time limit" }),
    e("unavailable", "B003", { reason: "referee unavailable", error: "boom" }),
    e("bug", "B003", { reason: "a real bug" }),
  ];
  const gaps = notCheckedSection(log, 0).join("\n");
  assert.match(gaps, /- B001: the Referee call failed 2 times \(referee unavailable\), last: claude ran past its time limit/);
  assert.match(gaps, /- B003: the Referee call failed 1 time \(referee unavailable\), last: boom/);
  assert.doesNotMatch(rejectedSection(log).join("\n"), /unavailable/);
  assert.match(bugRow(log, "B001").work.referee, /no answer: referee unavailable 2 times/);
  assert.match(bugRow(log, "B003").work.referee, /^bug: a real bug$/);
});
