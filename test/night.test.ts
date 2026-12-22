import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import type { LogEntry } from "../src/log/runLog.ts";
import { FIXER_ENV_NAMES, changedLine, parseResultJson, runFixer, tirionArgs } from "../src/night/fixer.ts";
import { takeLock } from "../src/night/lock.ts";
import { pickJob } from "../src/night/order.ts";
import { parseSettings } from "../src/night/settings.ts";
import { fixerRunsTonight, judgedAttempts, openNight } from "../src/night/tally.ts";
import { PROJECT_ROOT, projectPath } from "../src/safety/paths.ts";
import { checkCommit } from "../src/safety/programs.ts";
import { byCodeUnit } from "../src/util/order.ts";

const FAKE = join(PROJECT_ROOT, "test/fixtures/fake-tirion.ts");

function scratch(): string {
  const base = join(PROJECT_ROOT, "night/.tmp");
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, "unit-"));
}

test("project paths: inside is resolved, outside and symlink escapes are refused", () => {
  const dir = scratch();
  assert.equal(projectPath(join(dir, "new/file.json")), join(dir, "new/file.json"));
  assert.throws(() => projectPath("/etc/passwd"), /outside the project/);
  assert.throws(() => projectPath(join(PROJECT_ROOT, "../x")), /outside the project/);
  symlinkSync(tmpdir(), join(dir, "out"));
  assert.throws(() => projectPath(join(dir, "out/secret")), /outside the project/);
  assert.throws(() => projectPath(""), /not a usable path/);
});

test("checked values and locale-free order", () => {
  assert.equal(checkCommit("1df3b88"), "1df3b88");
  assert.throws(() => checkCommit("--upload-pack=x"), /not a valid commit/);
  assert.deepEqual(["b", "B", "a", "é"].sort(byCodeUnit), ["B", "a", "b", "é"]);
});

test("Tirion's arguments are the required ones and never --allow-network", () => {
  const args = tirionArgs("/w", "/p.md", 870);
  assert.deepEqual(args, [
    "--cd", "/w", "--access", "workspace", "--shell-sandbox", "required", "--prompt-permission-mode", "allow-and-record",
    "--format", "result-json", "--timeout", "870", "--prompt", "@/p.md",
  ]);
  assert.ok(!args.includes("--allow-network"));
});

test("only checked fields of the result JSON are kept", () => {
  const r = parseResultJson(JSON.stringify({ session_id: "sess_1", outcome: { status: "completed" }, final_text: "Done.\nCHANGED: clamp the exit\x1b[31m spot", usage: { input_tokens: 5, bad: "x" } }));
  assert.deepEqual(r, { sessionId: "sess_1", outcome: "completed", changed: "clamp the exit [31m spot", usage: { input_tokens: 5 }, error: null });
  assert.equal(parseResultJson("not json").sessionId, null);
  assert.equal(parseResultJson(JSON.stringify({ session_id: "../../etc" })).sessionId, null);
  assert.equal(changedLine(""), "no description");
});

function fixerSetup(script: string[]) {
  const dir = scratch();
  const worktree = join(dir, "wt");
  mkdirSync(worktree);
  writeFileSync(join(worktree, "a.txt"), "x\n");
  const promptFile = join(dir, "prompt.md");
  writeFileSync(promptFile, "Rule: test\n");
  const envFile = join(dir, "env.jsonl");
  const plan = join(dir, "plan.json");
  writeFileSync(plan, JSON.stringify({ script, countFile: join(dir, "c.txt"), envFile, edit: { file: "a.txt", search: "x", replace: "y" }, test: { file: "test/t.test.ts", content: "t" } }));
  const settings = { program: "node" as const, args: [FAKE, "--plan", plan], model: "m", runsPerNight: 25, minutesPerRun: 1, attemptsPerBug: 2, retryWaitSeconds: 0, connectionRetrySeconds: 0 };
  return { worktree, promptFile, envFile, settings };
}

test("the Fixer runs through Omega with only the listed variables: a fake secret in the parent does not arrive", async () => {
  const f = fixerSetup(["fix"]);
  process.env.ANP_FAKE_SECRET = "sk-fake-do-not-leak";
  try {
    const r = await runFixer({ bug: "B001", worktree: f.worktree, promptFile: f.promptFile, settings: f.settings });
    assert.equal(r.status, "done");
    assert.equal(r.sessionId, "fake-1");
    assert.match(r.changed, /^a\.txt: y/);
  } finally {
    delete process.env.ANP_FAKE_SECRET;
  }
  const seen = JSON.parse(readFileSync(f.envFile, "utf8").trim()) as { env: string[]; promptHasRule: boolean };
  assert.deepEqual(seen.env, [...FIXER_ENV_NAMES].sort());
  assert.ok(seen.promptHasRule);
  assert.equal(readFileSync(join(f.worktree, "a.txt"), "utf8"), "y\n");
});

test("exit 75 is reported as the provider being unavailable", async () => {
  const f = fixerSetup(["75"]);
  const r = await runFixer({ bug: "B001", worktree: f.worktree, promptFile: f.promptFile, settings: f.settings });
  assert.deepEqual([r.status, r.exitCode], ["unavailable", 75]);
});

const entry = (step: string, result: string, over: Partial<LogEntry> = {}): LogEntry => ({ time: "2026-12-22T01:00:00.000Z", pid: 1, step, result, ...over });

test("Fixer runs are counted from the log: a killed run and an exit-75 run both count toward the cap", () => {
  const log = [
    entry("night", "start", { data: { date: "2026-12-22", endsAt: "2026-12-22T09:00:00.000Z" } }),
    entry("fix", "start", { bug: "B001", data: { run: "B001-r1", rule: "jump" } }), // killed: no end
    entry("fix", "start", { bug: "B001", data: { run: "B001-r2", rule: "jump" } }),
    entry("fix", "unavailable", { bug: "B001", data: { run: "B001-r2" } }),
    entry("fix", "start", { bug: "B001", data: { run: "B001-r3", rule: "jump" } }),
    entry("fix", "done", { bug: "B001", data: { run: "B001-r3" } }),
    entry("judge", "rejected", { bug: "B001" }),
  ];
  const night = openNight(log, new Date("2026-12-22T02:00:00.000Z"));
  assert.ok(night);
  assert.equal(fixerRunsTonight(log, night), 3);
  assert.equal(judgedAttempts(log, "B001"), 1);
  assert.equal(openNight(log, new Date("2026-12-22T10:00:00.000Z")), null, "a night past its end is not continued");
});

test("job order: unfinished first, then most findings; no third run for a rule while another has had none", () => {
  const job = (bug: string, rule: string, count: number, unfinished = false) => ({ key: bug, bug, rule, count, unfinished });
  const open = [job("B001", "jump", 50), job("B002", "stuck", 3), job("B003", "jump", 9)];
  assert.equal(pickJob(open, new Map())?.bug, "B001");
  assert.equal(pickJob(open, new Map([["jump", 2]]))?.bug, "B002");
  assert.equal(pickJob(open, new Map([["jump", 2], ["stuck", 1]]))?.bug, "B001");
  assert.equal(pickJob([...open, job("B004", "jump", 1, true)], new Map([["jump", 5]]))?.bug, "B004");
});

test("the lock stops a second copy and takes over a stale one", () => {
  const file = join(scratch(), "night.lock");
  const a = takeLock(file);
  assert.throws(() => takeLock(file), /another copy is running/);
  a.release();
  const dead = spawnSync(process.execPath, ["-e", "console.log(process.pid)"], { encoding: "utf8" });
  const pid = Number(dead.stdout.trim());
  writeFileSync(file, JSON.stringify({ pid, host: "x", started: null }));
  // another host: left alone
  assert.throws(() => takeLock(file), /another copy/);
  writeFileSync(file, JSON.stringify({ pid, host: hostname(), started: null }));
  const b = takeLock(file);
  assert.equal(b.tookOverFrom, pid);
  b.release();
});

test("settings that do not match are refused", () => {
  const good = JSON.parse(readFileSync(join(PROJECT_ROOT, "night.settings.json"), "utf8")) as Record<string, any>;
  assert.equal(parseSettings(good).fixer.runsPerNight, 25);
  assert.throws(() => parseSettings({ ...good, runDir: "/tmp/x" }), /outside the project|not allowed/);
  assert.throws(() => parseSettings({ ...good, fixer: { ...good.fixer, program: "bash" } }), /program/);
  assert.throws(() => parseSettings({ ...good, fixer: { ...good.fixer, args: ["$(rm -rf ~)"] } }), /not allowed/);
  assert.throws(() => parseSettings({ ...good, game: { ...good.game, baseCommit: "main" } }), /baseCommit/);
});
