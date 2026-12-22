import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tallyBugs } from "../src/bugs/examples.ts";
import { BugQueue, type Found, bugKey } from "../src/bugs/queue.ts";
import { readLog } from "../src/log/runLog.ts";
import type { Finding } from "../src/rules/types.ts";

const finding = (over: Partial<Finding> = {}): Finding => ({
  rule: "inside-building", step: 1009, time: 16.82, seconds: 0.25, who: "person",
  position: { x: 191.07, z: 44.75 }, detail: "person centre inside building", ...over,
});

const found = (over: Partial<Found> = {}): Found => ({
  recording: "night/recordings/s4-n1.json", finding: finding(), gameCommit: "1df3b88",
  situation: { thing: "person", before: "got-out", spot: "building-edge" }, seed: 4, night: 1, style: "on-foot", steps: 3901, ...over,
});

async function tempFiles(t: { after: (fn: () => Promise<void>) => void }) {
  const dir = await mkdtemp(join(tmpdir(), "anp-bugs-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { queue: join(dir, "queue.jsonl"), log: join(dir, "run-log.jsonl") };
}

test("the key is rule + situation + style, not the city", () => {
  assert.equal(bugKey(finding(), found().situation, "on-foot"), "inside-building:person/got-out/building-edge:on-foot");
});

test("the same bug found again is one job with a count, and its number holds after reopening", async (t) => {
  const f = await tempFiles(t);
  const q = new BugQueue({ filePath: f.queue, logPath: f.log });
  assert.deepEqual(q.report(found()), { bug: "B001", key: "inside-building:person/got-out/building-edge:on-foot", isNew: true });
  const jump = found({ finding: finding({ rule: "jump", who: "traffic 3" }), situation: { thing: "traffic", before: "moving", spot: "crossing" } });
  assert.equal(q.report(jump).bug, "B002");
  const again = q.report(found({ seed: 77, steps: 900, finding: finding({ seconds: 1.2, position: { x: 5, z: 5 } }) }));
  assert.deepEqual([again.bug, again.isNew], ["B001", false]);
  q.close();

  const reopened = new BugQueue({ filePath: f.queue, logPath: f.log });
  assert.equal(reopened.jobs().length, 2);
  assert.equal(reopened.numberOf("jump:traffic/moving/crossing:on-foot"), "B002");
  const tally = tallyBugs(readLog(f.log).entries);
  assert.equal(tally.get("B001")?.count, 2);
  assert.equal(tally.get("B001")?.best.seed, 77, "the longer stay is the better example");
  const payload = reopened.jobs()[0]?.payload as unknown as Found;
  assert.deepEqual([payload.recording, payload.gameCommit, payload.finding.rule], ["night/recordings/s4-n1.json", "1df3b88", "inside-building"]);
  const first = readLog(f.log).entries.find((e) => e.step === "find");
  assert.deepEqual([first?.data?.rule, first?.data?.findingSeconds, first?.data?.detail], ["inside-building", 0.25, "person centre inside building"], "the report can show what was measured");
  reopened.close();
});

test("after kill -9 of the lease holder, a new process takes the job at once, with no second job", async (t) => {
  const f = await tempFiles(t);
  const child = spawn(process.execPath, [join(import.meta.dirname, "fixtures/hold-lease.ts"), f.queue, f.log, JSON.stringify(found())], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const [line] = (await once(child.stdout, "data")) as [Buffer];
  const held = JSON.parse(line.toString()) as { bug: string; leaseId: string };
  assert.equal(held.bug, "B001");
  child.kill("SIGKILL");
  await once(child, "exit");

  // Lease lasts an hour, so only the dead-holder check can free it.
  const q = new BugQueue({ filePath: f.queue, logPath: f.log, leaseMs: 3_600_000 });
  assert.equal(q.jobs().length, 1);
  assert.equal(q.jobs()[0]?.state, "leased");
  const t0 = performance.now();
  const taken = q.take();
  assert.ok(performance.now() - t0 < 2000, "took over without waiting for the lease to run out");
  assert.equal(taken?.bug, "B001");
  assert.notEqual(taken?.leaseId, held.leaseId);
  assert.equal(q.report(found()).isNew, false);
  assert.equal(q.jobs().length, 1);
  q.complete(taken!.leaseId);
  q.close();

  const entries = readLog(f.log).entries;
  const takeover = entries.find((e) => e.step === "takeover");
  assert.equal(takeover?.data?.deadPid, child.pid);
  assert.deepEqual(new Set(entries.map((e) => e.pid)), new Set([child.pid, process.pid]));

  const reopened = new BugQueue({ filePath: f.queue, logPath: f.log });
  assert.deepEqual(reopened.jobs().map((j) => [j.idempotencyKey, j.state]), [["inside-building:person/got-out/building-edge:on-foot", "done"]]);
  reopened.close();
});

test("a live holder's lease is not taken", async (t) => {
  const f = await tempFiles(t);
  const a = new BugQueue({ filePath: f.queue, logPath: f.log, workerId: "a" });
  a.report(found());
  assert.ok(a.take());
  const b = new BugQueue({ filePath: f.queue, logPath: f.log, workerId: "b" });
  assert.equal(b.take(), undefined);
  a.close();
  b.close();
});
