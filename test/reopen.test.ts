import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tallyBugs } from "../src/bugs/examples.ts";
import { sinceClose } from "../src/bugs/after.ts";
import { type BugPayload, BugQueue, type Found, bugKey } from "../src/bugs/queue.ts";
import { MAX_ROUNDS, bugLabel, jobKey, roundId, splitId, splitJobKey } from "../src/bugs/rounds.ts";
import { type LogEntry, appendLog, readLog } from "../src/log/runLog.ts";
import { saveState } from "../src/night/bugState.ts";
import { BugLoop } from "../src/night/bugLoop.ts";
import type { NightContext } from "../src/night/bugSteps.ts";
import { runFiles } from "../src/night/files.ts";
import { GameRepo, bugLine, bugOfMessage } from "../src/night/gameRepo.ts";
import { Players } from "../src/night/players.ts";
import { parseSettings } from "../src/night/settings.ts";
import { judgedAttempts } from "../src/night/tally.ts";
import type { BugWorkflows } from "../src/night/workflow.ts";
import { buildReport } from "../src/report/report.ts";
import type { Finding } from "../src/rules/types.ts";
import { PROJECT_ROOT } from "../src/safety/paths.ts";
import { checkBranch, checkBug, programPath } from "../src/safety/programs.ts";

function scratch(): string {
  const base = join(PROJECT_ROOT, "night/.tmp");
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, "reopen-"));
}

const finding = (over: Partial<Finding> = {}): Finding => ({
  rule: "inside-building", step: 100, time: 1.67, seconds: 0.25, who: "person", position: { x: 20, z: 0 }, detail: "fake", ...over,
});

const found = (over: Partial<Found> = {}): Found => ({
  recording: "night/recordings/x.json", finding: finding(), gameCommit: "aaaaaaa",
  situation: { thing: "person", before: "got-out", spot: "building-edge" }, seed: 1, night: 1, style: "random", steps: 900, ...over,
});

const KEY = "inside-building:person/got-out/building-edge:random";

/** Versions in a line: aaaaaaa (base), then bbbbbbb (fix 1), then ccccccc (fix 2). A version holds itself and the ones before it. */
const LINE = ["aaaaaaa", "bbbbbbb", "ccccccc"];
const contains = (version: string, commit: string): boolean => {
  const v = LINE.findIndex((c) => version.startsWith(c) || c.startsWith(version));
  const c = LINE.findIndex((x) => commit.startsWith(x) || x.startsWith(commit));
  return v >= 0 && c >= 0 && v >= c;
};

function queueIn(dir: string) {
  const files = runFiles(dir);
  mkdirSync(files.bugs, { recursive: true });
  return { files, queue: new BugQueue({ filePath: files.queue, logPath: files.log, contains }) };
}

/** Take the bug's job and close it the way the bug loop does. */
function close(queue: BugQueue, job: string, outcome: string, commit?: string): void {
  const t = queue.take(job)!;
  queue.complete(t.leaseId, { outcome, ...(commit ? { commit } : {}) });
}

test("names of rounds: B001r2, its job key, branch, and the commit line \"Bug: B001 (round 2)\"", () => {
  assert.equal(roundId("B001", 1), "B001");
  assert.equal(roundId("B001", 2), "B001r2");
  assert.deepEqual(splitId("B001r2"), { bug: "B001", round: 2 });
  assert.equal(bugLabel("B001r2"), "B001 (round 2)");
  assert.equal(bugLabel("B001"), "B001");
  assert.equal(jobKey(KEY, 1), KEY);
  assert.deepEqual(splitJobKey(jobKey(KEY, 2)), { key: KEY, round: 2 });
  assert.equal(checkBug("B001r2"), "B001r2");
  assert.equal(checkBranch("playtest/2026-12-22-B001r2"), "playtest/2026-12-22-B001r2");
  assert.equal(bugLine("B001"), "Bug: B001");
  assert.equal(bugLine("B001r2"), "Bug: B001 (round 2)");
  assert.equal(bugOfMessage("Fix B001 (round 2), jump: x\n\nBug: B001 (round 2)\nSeed: 1"), "B001r2");
  assert.equal(bugOfMessage("Fix B001\n\nBug: B001\n"), "B001");
});

test("the bug key does not depend on the seed or the night number", () => {
  const a = found({ seed: 1, night: 1 });
  const b = found({ seed: 9, night: 7 });
  assert.equal(bugKey(a.finding, a.situation, a.style), bugKey(b.finding, b.situation, b.style));
  const { queue } = queueIn(scratch());
  assert.equal(queue.report(a).bug, "B001");
  assert.deepEqual([queue.report(b).bug, queue.jobs().length], ["B001", 1]);
  queue.close();
});

test("1: a committed bug found again on a version with its commit is reopened as round 2, once; older versions only count", () => {
  const { files, queue } = queueIn(scratch());
  queue.report(found());
  queue.report(found({ finding: finding({ rule: "jump", who: "traffic 3" }), situation: { thing: "traffic", before: "moving", spot: "crossing" } }));
  close(queue, KEY, "committed", "bbbbbbb1234");
  // A batch still on the old version: just counted.
  assert.deepEqual(queue.report(found({ gameCommit: "aaaaaaa", seed: 2 })), { bug: "B001", key: KEY, isNew: false });
  // On the version with the fix: reopened with the new recording.
  const r = queue.report(found({ gameCommit: "bbbbbbb", seed: 3, recording: "night/recordings/new.json" }));
  assert.deepEqual(r, { bug: "B001r2", key: KEY, isNew: false, reopened: true });
  assert.equal(queue.jobs().length, 3);
  assert.equal(queue.numberOf(jobKey(KEY, 2)), "B001r2");
  assert.equal(queue.numberOf("jump:traffic/moving/crossing:random"), "B002", "other bugs keep their numbers");
  const entries = readLog(files.log).entries;
  const line = entries.find((e) => e.step === "bug" && e.result === "reopened")!;
  assert.equal(line.bug, "B001r2");
  assert.deepEqual(line.data, { of: "B001", round: 2, key: KEY, count: 3, version: "bbbbbbb", commit: "bbbbbbb1234", closedAs: "committed" });
  assert.equal(entries.filter((e) => e.step === "find" && e.result === "reopened").length, 1);
  // Found again while round 2 is open: counted on round 2.
  assert.equal(queue.report(found({ gameCommit: "bbbbbbb", seed: 4 })).bug, "B001r2");
  assert.equal(tallyBugs(readLog(files.log).entries).get("B001r2")?.count, 2);
  const t = queue.take(jobKey(KEY, 2))!;
  assert.equal(t.bug, "B001r2");
  assert.equal((t.payload as BugPayload).recording, "night/recordings/new.json");
  queue.complete(t.leaseId, { outcome: "committed", commit: "ccccccc9999" });
  // At the limit of rounds: no round 3.
  assert.equal(MAX_ROUNDS, 2);
  assert.deepEqual(queue.report(found({ gameCommit: "ccccccc", seed: 5 })), { bug: "B001r2", key: KEY, isNew: false });
  assert.equal(queue.jobs().length, 3);
  queue.close();
});

test("1: an already-fixed bug is reopened the same way; rejected, needs V and not-a-bug never are", () => {
  const { queue } = queueIn(scratch());
  const other = (rule: Finding["rule"]) => found({ finding: finding({ rule }), situation: { thing: "person", before: "still", spot: "road" } });
  queue.report(found());
  queue.report(other("jump"));
  queue.report(other("stuck"));
  queue.report(other("overlap"));
  close(queue, KEY, "already-fixed", "bbbbbbb");
  close(queue, "jump:person/still/road:random", "rejected");
  close(queue, "stuck:person/still/road:random", "needs-v");
  close(queue, "overlap:person/still/road:random", "not-a-bug");
  assert.equal(queue.report(found({ gameCommit: "ccccccc" })).bug, "B001r2");
  assert.equal(queue.report({ ...other("jump"), gameCommit: "ccccccc" }).bug, "B002");
  assert.equal(queue.report({ ...other("stuck"), gameCommit: "ccccccc" }).bug, "B003");
  assert.equal(queue.report({ ...other("overlap"), gameCommit: "ccccccc" }).bug, "B004");
  assert.equal(queue.jobs().length, 5);
  queue.close();
});

test("1: the bug loop works a reopened round under its own name, and attempts count per round", async () => {
  const { files, queue } = queueIn(scratch());
  queue.report(found());
  const ran: string[] = [];
  const flows = {
    unfinished: async () => false,
    nextStep: async () => null,
    run: async (bug: string) => {
      ran.push(bug);
      saveState(files, { ...JSON.parse(readFileSync(join(files.bugs, bug, "state.json"), "utf8")), outcome: "committed", commit: bug === "B001" ? "bbbbbbb" : "ccccccc" });
      return { status: "succeeded", steps: [] };
    },
  } as unknown as BugWorkflows;
  const ctx = { settings: { bugPollSeconds: 1, fixer: { runsPerNight: 25, retryWaitSeconds: 0 } }, files, night: { startIndex: 0, date: "2026-12-22", endsAt: "" }, repo: { worktreesUnder: () => [] } } as unknown as NightContext;
  await new BugLoop(ctx, queue, flows).run(Date.now() + 30_000, new AbortController().signal, () => true);
  assert.equal(queue.report(found({ gameCommit: "bbbbbbb" })).bug, "B001r2");
  await new BugLoop(ctx, queue, flows).run(Date.now() + 30_000, new AbortController().signal, () => true);
  assert.deepEqual(ran, ["B001", "B001r2"]);
  const entries = readLog(files.log).entries;
  assert.deepEqual(entries.filter((e) => e.step === "bug" && e.result === "committed").map((e) => [e.bug, e.data?.commit]), [["B001", "bbbbbbb"], ["B001r2", "ccccccc"]]);
  const judged: LogEntry[] = [
    { time: "", pid: 1, step: "judge", result: "rejected", bug: "B001" },
    { time: "", pid: 1, step: "judge", result: "rejected", bug: "B001" },
  ];
  assert.equal(judgedAttempts(judged, "B001r2"), 0, "round 2 starts with all its attempts");
  queue.close();
});

test("1: commit-once holds per round: the search for B001 does not find round 2's commit, and the other way round", () => {
  const dir = scratch();
  const git = (args: string[]) => execFileSync(programPath("git"), ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" });
  git(["init", "--quiet", "-b", "playtest/2026-12-22"]);
  mkdirSync(join(dir, "src/sim"), { recursive: true });
  writeFileSync(join(dir, "src/sim/a.ts"), "1\n");
  git(["add", "."]);
  git(["commit", "--quiet", "-m", `Fix B001, jump: one\n\n${bugLine("B001")}`]);
  const repo = new GameRepo(dir);
  const first = repo.findBugCommit("playtest/2026-12-22", "B001");
  assert.ok(first);
  assert.equal(repo.findBugCommit("playtest/2026-12-22", "B001r2"), null);
  writeFileSync(join(dir, "src/sim/a.ts"), "2\n");
  const second = repo.commit(dir, ["src/sim"], `Fix B001 (round 2), jump: two\n\n${bugLine("B001r2")}`);
  assert.equal(repo.findBugCommit("playtest/2026-12-22", "B001r2"), second);
  assert.equal(repo.findBugCommit("playtest/2026-12-22", "B001"), first);
  assert.match(repo.message(second), /^Bug: B001 \(round 2\)$/m);
  assert.ok(repo.contains(second.slice(0, 7), first));
  assert.ok(!repo.contains(first.slice(0, 7), second));
  assert.ok(!repo.contains("unknown", first));
});

/** A log with B001 fixed in bbbbbbb and B002 closed as already fixed by it. */
function closedLog(files: ReturnType<typeof runFiles>): void {
  const jumpKey = "jump:traffic/moving/crossing:random";
  appendLog(files.log, { step: "find", result: "new", bug: "B001", data: { key: KEY, rule: "inside-building", version: "aaaaaaa", seed: 1, night: 1, style: "random" } });
  appendLog(files.log, { step: "find", result: "new", bug: "B002", data: { key: jumpKey, rule: "jump", version: "aaaaaaa", seed: 1, night: 2, style: "random" } });
  appendLog(files.log, { step: "commit", result: "done", bug: "B001", data: { commit: "bbbbbbb1234", branch: "playtest/2026-12-22" } });
  appendLog(files.log, { step: "bug", result: "committed", bug: "B001", data: { commit: "bbbbbbb1234" } });
  appendLog(files.log, { step: "already-fixed", result: "closed", bug: "B002", data: { before: "shrink", by: "B001", commit: "bbbbbbb1234", key: jumpKey } });
  appendLog(files.log, { step: "bug", result: "already-fixed", bug: "B002", data: { commit: "bbbbbbb1234" } });
}

test("2: after \"already fixed\", the nights since on versions with the closing commit are logged, and the report claims only that", async () => {
  const dir = scratch();
  const { files, queue } = queueIn(dir);
  closedLog(files);
  const p = new Players({ settings: { workers: 1, batch: 10, firstSeed: 1, nights: [1], styles: ["careful"], maxNights: 30 }, files, gameDir: dir, queue, start: 0, contains });
  const versions = ["aaaaaaa", "bbbbbbb", "ccccccc"];
  let k = 0;
  p.playBatchFn = async (tasks) => p.logBatch(tasks, versions[k++]!, 0, 1);
  await p.run(Date.now() + 10_000, new AbortController().signal);
  const entries = readLog(files.log).entries;
  const batches = entries.filter((e) => e.step === "play" && e.result === "batch");
  assert.deepEqual(batches.map((e) => [e.data?.version, e.data?.holds, e.data?.nights]), [["aaaaaaa", [], 10], ["bbbbbbb", ["B001"], 10], ["ccccccc", ["B001"], 10]]);
  const last = entries.findLast((e) => e.step === "already-fixed" && e.result === "not-seen")!;
  assert.deepEqual(last.data, { bugs: { B002: { commit: "bbbbbbb1234", nights: 20, foundAgain: 0 } } });
  const r = buildReport(readLog(files.log));
  assert.match(r, /- B002: closed as already fixed \(by bbbbbbb1234\); not seen again in 20 nights\n/);
  assert.doesNotMatch(r, /B002[^\n]*(fixed for good|never)/);
  // The key found on a version with the commit, with no round left: no longer "not seen".
  appendLog(files.log, { step: "find", result: "again", bug: "B002", data: { key: "jump:traffic/moving/crossing:random", version: "ccccccc" } });
  assert.equal(sinceClose(readLog(files.log).entries, contains).B002?.foundAgain, 1);
  queue.close();
});

test("3: each accepted fix shows findings of its situation per 1,000 nights before and after, from the log's versions", () => {
  const files = runFiles(scratch());
  closedLog(files);
  const batch = (version: string, holds: string[], nights: number) => appendLog(files.log, { step: "play", result: "batch", data: { nights, version, holds } });
  const find = (version: string) => appendLog(files.log, { step: "find", result: "again", bug: "B001", data: { key: KEY, version } });
  batch("aaaaaaa", [], 2000);
  for (let k = 0; k < 9; k++) find("aaaaaaa"); // with the first find line: 10 before
  batch("bbbbbbb", ["B001"], 4000);
  find("bbbbbbb");
  find("fffffff"); // a version no play line names
  const r = buildReport(readLog(files.log));
  assert.match(r, /## Findings per 1,000 nights, before and after each fix/);
  assert.match(r, /\| B001 \| bbbbbbb1234 \| 2000 \| 10 \| 5\.0 \| 4000 \| 1 \| 0\.3 \| 1 \|/);
  // An old log without versions says so, and makes up nothing.
  const old = runFiles(scratch());
  appendLog(old.log, { step: "commit", result: "done", bug: "B001", data: { commit: "bbbbbbb1234" } });
  appendLog(old.log, { step: "play", result: "batch", data: { nights: 32 } });
  assert.match(buildReport(readLog(old.log)), /The log does not say which version each batch played, so this is not in the log\./);
});

test("1: the report shows a reopened bug and the round it became", () => {
  const files = runFiles(scratch());
  closedLog(files);
  appendLog(files.log, { step: "find", result: "reopened", bug: "B001r2", data: { key: KEY, version: "ccccccc" } });
  appendLog(files.log, { step: "bug", result: "reopened", bug: "B001r2", data: { of: "B001", round: 2, key: KEY, count: 2, version: "ccccccc", commit: "bbbbbbb1234", closedAs: "committed" } });
  const r = buildReport(readLog(files.log));
  assert.match(r, /- B001: fixed in bbbbbbb1234; found again on ccccccc, which holds that commit; reopened as B001 \(round 2\) \(found 2× in all\)/);
  assert.match(r, /\| B001r2 \| NOT FIXED \(open, last: reopened\) \|/);
});

test("4: the settings play nights 1 to 10 and ask the Coach after 4000 nights, at most 12 times", () => {
  const s = parseSettings(JSON.parse(readFileSync(join(PROJECT_ROOT, "night.settings.json"), "utf8")));
  assert.deepEqual(s.players.nights, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual([s.coach.afterNights, s.coach.perNight], [4000, 12]);
});
