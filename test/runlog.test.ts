import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendLog, readLog, startHeartbeat } from "../src/log/runLog.ts";

async function logFile(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "anp-log-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, "run-log.jsonl");
}

test("each entry is one JSON line with UTC time, pid, step and result", async (t) => {
  const file = await logFile(t);
  appendLog(file, { step: "shrink", result: "ok", bug: "B001", session: "s-1", data: { before: 3901, after: 530 } });
  appendLog(file, { step: "find", result: "new" });
  const lines = readFileSync(file, "utf8").split("\n");
  assert.equal(lines.length, 3);
  assert.equal(lines[2], "");
  const first = JSON.parse(lines[0]!);
  assert.deepEqual(Object.keys(first), ["time", "pid", "step", "result", "bug", "session", "data"]);
  assert.match(first.time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.equal(first.pid, process.pid);
  assert.deepEqual(Object.keys(JSON.parse(lines[1]!)), ["time", "pid", "step", "result"]);
});

test("a cut-off last line is skipped, and the next writer starts a new line after it", async (t) => {
  const file = await logFile(t);
  appendLog(file, { step: "fix", result: "start", bug: "B001" });
  appendFileSync(file, '{"time":"2026-12-22T01:02:03.000Z","pid":4');
  assert.deepEqual(readLog(file).entries.map((e) => e.step), ["fix"]);
  assert.equal(readLog(file).cutOff, 1);

  appendLog(file, { step: "fix", result: "resume", bug: "B001" });
  const before = readFileSync(file, "utf8");
  const read = readLog(file);
  assert.deepEqual(read.entries.map((e) => e.result), ["start", "resume"]);
  assert.equal(read.cutOff, 1);

  appendLog(file, { step: "fix", result: "done" });
  assert.ok(readFileSync(file, "utf8").startsWith(before), "the file is only appended to");
});

test("a line that is not a cut-off entry is an error, not skipped", async (t) => {
  const file = await logFile(t);
  appendFileSync(file, 'garbage\n{"time":"x","pid":1,"step":"a","result":"b"}\n');
  assert.throws(() => readLog(file), /line 1 is not a log entry/);
});

test("the heartbeat writes a line with its facts on each tick", async (t) => {
  const file = await logFile(t);
  let nights = 0;
  const stop = startHeartbeat(file, () => ({ nights: ++nights }), 20);
  await new Promise((r) => setTimeout(r, 75));
  stop();
  const beats = readLog(file).entries.filter((e) => e.step === "heartbeat");
  assert.ok(beats.length >= 2);
  assert.deepEqual(beats[0]?.data, { nights: 1 });
});
