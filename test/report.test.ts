import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readLog } from "../src/log/runLog.ts";
import { buildReport } from "../src/report/report.ts";
import { PROJECT_ROOT } from "../src/safety/paths.ts";

const SAMPLE = join(PROJECT_ROOT, "test/fixtures/sample-run-log.jsonl");

function scratch(): string {
  const base = join(PROJECT_ROOT, "night/.tmp");
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, "report-"));
}

const line = (o: Record<string, unknown>) => `${JSON.stringify(o)}\n`;

/** The table row of one bug. */
const rowOf = (report: string, bug: string): string => report.split("\n").find((l) => l.startsWith(`| ${bug} |`)) ?? "";

test("the sample log: run, processes, nights, rules and the end of the run", () => {
  const r = buildReport(readLog(SAMPLE));
  assert.match(r, /- Start: 2026-12-21T22:00:00\.000Z/);
  assert.match(r, /- End: 2026-12-21T23:00:05\.000Z \(stopped: nothing-left\)/);
  assert.match(r, /- Length: 1h 00m 05s\n/);
  assert.match(r, /- Longest gap between heartbeats: 57m 59s \(2026-12-21T22:02:01\.000Z to 2026-12-21T23:00:00\.000Z\)/);
  assert.match(r, /\| 4100 \| night \| 2026-12-21T22:00:00\.000Z \| 2026-12-21T23:00:05\.000Z \| stopped \(nothing-left\) \|/);
  assert.match(r, /- Total: 8\n- careful: 2\n- clumsy: 2\n- on-foot: 2\n- random: 2\n/);
  assert.match(r, /\| inside-building \| 2 \| 1 \|/);
  assert.match(r, /\| jump \| 1 \| 1 \|/);
});

test("the sample log: one row per bug, rejected and unfixed ones as plain as the fixed one", () => {
  const r = buildReport(readLog(SAMPLE));
  assert.match(r, /4 bugs: 1 fixed, 1 rejected, 1 not-a-bug, 1 NOT FIXED \(open, never worked on\)\./);
  assert.match(r, /\| bug \| status \| rule \| seed and night \| found \| measured \| commit \| film \|/);
  assert.equal(rowOf(r, "B001"), "| B001 | fixed | inside-building | seed 1, night 1, careful | 2× | 4.1 s: inside the hall for 4.1 s | 0123456789abcdef0123456789abcdef01234567 | planned, not filmed yet |");
  assert.equal(rowOf(r, "B002"), "| B002 | rejected | jump | seed 2, night 1, clumsy | 1× | 0 s: moved 3.5 m in one step; walking allows 2 m | none | none |");
  assert.match(rowOf(r, "B003"), /\| not-a-bug \| stuck \|.*\| none \| none \|$/);
  assert.equal(rowOf(r, "B004"), "| B004 | NOT FIXED (open, never worked on) | overlap | seed 5, night 1, random | 1× | 2 s: two people in one place for 2 s (before shrinking) | none | none |");
});

/** The lines of one bug's part under "Work on each bug". */
const workOf = (report: string, bug: string): string => {
  const start = report.indexOf(`### ${bug} `);
  if (start < 0) return "";
  const end = report.slice(start + 1).search(/\n##/);
  return end < 0 ? report.slice(start) : report.slice(start, start + 1 + end);
};

test("the sample log: one short part per bug worked on, with the Judge's numbers that matter", () => {
  const r = buildReport(readLog(SAMPLE));
  const b1 = workOf(r, "B001");
  assert.match(b1, /^### B001 \(fixed\)\n\n- Referee: bug: people cannot walk through walls\n- Fixer run B001-r1 attempt 1: done, session tir-aaa111, 409 s\n/);
  assert.match(b1, /- Judge: accepted: all 9 checks passed; SonarQube was NOT checked \(breaks the old version: yes; findings on the new one: 0; variations that broke old \/ new: 17 \/ 0 of 20; game tests passed: 140; fresh nights on each version: 200\)\n/);
  assert.doesNotMatch(b1, /files\.|totalMs|oldPassed|kind\.stuck/);
  const b2 = workOf(r, "B002");
  assert.match(b2, /- Fixer run B002-r2 attempt 2: unavailable, session tir-ccc333, 59 s\n- Fixer run B002-r3 attempt 2: done, session tir-ccc333, 180 s\n/);
  assert.match(b2, /- Judge: rejected: replay: the recording still breaks the rule\n- Judge: rejected: files: changed src\/ui outside the allowed folders\n/);
  assert.match(workOf(r, "B003"), /- Referee: intended: the gate is closed at night on purpose\n- Fixer runs: none\n- Judge: not judged\n/);
  assert.equal(workOf(r, "B004"), "", "a bug never worked on has no part");
});

test("the sample log: a short summary at the top, from the log's numbers", () => {
  const r = buildReport(readLog(SAMPLE));
  assert.match(r, /^# Night report\n\nBuilt from night\/run-log\.jsonl only\.\n\n## Summary\n\n/);
  assert.match(r, /\n\nThe run went for 1h 00m 05s and stopped \(nothing-left\)\. 8 nights were played, with 5 findings of 4 bugs\. 1 fixed, 2 closed without a fix and 1 still open; the Fixer ran 4 times and the Judge accepted 1 of 3 fixes it judged\. Of 1 film asked for, 0 were made\.\n/);
});

test("the sample log: the cap, a usage limit, what was rejected and what was not checked", () => {
  const r = buildReport(readLog(SAMPLE));
  assert.match(r, /- night of 2026-12-21: Fixer runs 4 of 25; cap not reached; provider not there 1 times, 1 of them a usage limit/);
  assert.match(r, /- B002: the Judge rejected the fix: replay: the recording still breaks the rule/);
  assert.match(r, /- B003: the Referee said intended: the gate is closed at night on purpose/);
  assert.match(r, /- B001: SonarQube was not checked on the fix \(accepted\)/);
  assert.match(r, /- B001: the film was planned, not filmed yet/);
});

test("the same log gives the same report, byte for byte", () => {
  assert.equal(buildReport(readLog(SAMPLE)), buildReport(readLog(SAMPLE)));
});

test("a crash in the middle: both processes, the crash, and a run still going", () => {
  const dir = scratch();
  const file = join(dir, "run-log.jsonl");
  writeFileSync(file, [
    line({ time: "2026-12-22T00:00:00.000Z", pid: 11, step: "night", result: "start", data: { date: "2026-12-22", endsAt: "2026-12-22T08:00:00.000Z", hours: 8 } }),
    line({ time: "2026-12-22T00:01:00.000Z", pid: 11, step: "heartbeat", result: "alive", data: { nights: 0 } }),
    line({ time: "2026-12-22T00:02:00.000Z", pid: 11, step: "fix", result: "start", bug: "B001", data: { run: "B001-r1", attempt: 1, rule: "stuck" } }),
    line({ time: "2026-12-22T00:03:00.000Z", pid: 11, step: "night", result: "crashed", data: { error: "out of memory" } }),
    line({ time: "2026-12-22T00:10:00.000Z", pid: 12, step: "night", result: "resume", data: { date: "2026-12-22", endsAt: "2026-12-22T08:00:00.000Z" } }),
    line({ time: "2026-12-22T00:11:00.000Z", pid: 12, step: "heartbeat", result: "alive", data: { nights: 0 } }),
  ].join(""));
  const r = buildReport(readLog(file));
  assert.match(r, /- End: still running at 2026-12-22T00:11:00\.000Z/);
  assert.match(r, /- Length: 11m 00s so far/);
  assert.match(r, /- Longest gap between heartbeats: 10m 00s/);
  assert.match(r, /\| 11 \| night \| 2026-12-22T00:00:00\.000Z \| 2026-12-22T00:03:00\.000Z \| crashed \|/);
  assert.match(r, /\| 12 \| night \| 2026-12-22T00:10:00\.000Z \| 2026-12-22T00:11:00\.000Z \| no stop line \|/);
  assert.match(r, /Fixer runs 1 \(cap not in the log\)/, "a cap that is not in the log is not made up");
  assert.match(r, /B001-r1 attempt 1: no end line/);
  assert.match(r, /- B001: Fixer run B001-r1 has no end line/);
  assert.match(r, /\| B001 \| NOT FIXED \(open, never worked on\) \| stuck \| not in the log \| not in the log \| not in the log \|/);
});

test("processes: the night's first, film helpers by their own film lines, a killed night taken over", () => {
  const dir = scratch();
  const file = join(dir, "run-log.jsonl");
  writeFileSync(file, [
    line({ time: "2026-12-22T00:00:00.000Z", pid: 21, step: "night", result: "start", data: {} }),
    line({ time: "2026-12-22T00:01:00.000Z", pid: 21, step: "film", result: "started", bug: "B003", data: { name: "B003", pid: 31 } }),
    line({ time: "2026-12-22T00:01:30.000Z", pid: 31, step: "film", result: "measured", bug: "B003", data: { name: "B003" } }),
    line({ time: "2026-12-22T00:02:00.000Z", pid: 31, step: "film", result: "made", bug: "B003", data: { name: "B003", clip: "night/film/B003.mp4" } }),
    line({ time: "2026-12-22T00:03:00.000Z", pid: 21, step: "film", result: "started", bug: "B004", data: { name: "B004", pid: 32 } }),
    line({ time: "2026-12-22T00:03:30.000Z", pid: 32, step: "film", result: "failed", bug: "B004", data: { name: "B004", reason: "no browser" } }),
    line({ time: "2026-12-22T00:04:00.000Z", pid: 21, step: "film", result: "started", bug: "B005", data: { name: "B005", pid: 33 } }),
    line({ time: "2026-12-22T00:04:10.000Z", pid: 33, step: "film", result: "measured", bug: "B005", data: { name: "B005" } }),
    line({ time: "2026-12-22T00:05:00.000Z", pid: 21, step: "heartbeat", result: "alive", data: {} }),
    line({ time: "2026-12-22T00:06:30.000Z", pid: 22, step: "lock", result: "taken-over", data: { deadPid: 21 } }),
    line({ time: "2026-12-22T00:06:31.000Z", pid: 22, step: "night", result: "resume", data: {} }),
    line({ time: "2026-12-22T00:07:00.000Z", pid: 22, step: "night", result: "stop", data: { reason: "time" } }),
  ].join(""));
  const r = buildReport(readLog(file));
  const rows = r.split("\n").filter((l) => /^\| \d+ \|/.test(l));
  assert.deepEqual(rows, [
    "| 21 | night | 2026-12-22T00:00:00.000Z | 2026-12-22T00:05:00.000Z | killed or crashed; taken over by 22 after 90 s |",
    "| 22 | night | 2026-12-22T00:06:30.000Z | 2026-12-22T00:07:00.000Z | stopped (time) |",
    "| 31 | film of B003 | 2026-12-22T00:01:30.000Z | 2026-12-22T00:02:00.000Z | finished |",
    "| 32 | film of B004 | 2026-12-22T00:03:30.000Z | 2026-12-22T00:03:30.000Z | failed |",
    "| 33 | film of B005 | 2026-12-22T00:04:10.000Z | 2026-12-22T00:04:10.000Z | no end line |",
  ]);
});

test("film.crew off: the film is planned, and npm run film later adds the clip to the same log", () => {
  const dir = scratch();
  const file = join(dir, "run-log.jsonl");
  writeFileSync(file, [
    line({ time: "2026-12-22T00:00:00.000Z", pid: 41, step: "night", result: "start", data: {} }),
    line({ time: "2026-12-22T00:01:00.000Z", pid: 41, step: "find", result: "new", bug: "B001", data: { rule: "stuck", seed: 1, night: 1, style: "careful" } }),
    line({ time: "2026-12-22T00:02:00.000Z", pid: 41, step: "film", result: "planned", bug: "B001", data: { file: "night/bugs/B001/film-plan.json" } }),
    line({ time: "2026-12-22T00:03:00.000Z", pid: 41, step: "night", result: "stop", data: { reason: "time" } }),
  ].join(""));
  const before = buildReport(readLog(file));
  assert.match(rowOf(before, "B001"), /\| planned, not filmed yet \|$/);
  assert.match(before, /- B001: the film was planned, not filmed yet/);
  appendFileSync(file, [
    line({ time: "2026-12-22T09:00:00.000Z", pid: 51, step: "film", result: "measured", bug: "B001", data: { name: "B001" } }),
    line({ time: "2026-12-22T09:05:00.000Z", pid: 51, step: "film", result: "made", bug: "B001", data: { name: "B001", clip: "night/film/B001.mp4", title: "night/film/B001-title.png" } }),
  ].join(""));
  const after = buildReport(readLog(file));
  assert.match(rowOf(after, "B001"), /\| night\/film\/B001\.mp4 \|$/);
  assert.doesNotMatch(after, /the film was/);
  assert.match(after, /\| 51 \| film of B001 \| .* \| finished \|/);
  assert.match(after, /Of 1 film asked for, 1 was made\./);
});

test("clip paths in the log are absolute; the report shows them relative to the project folder", () => {
  const dir = scratch();
  const file = join(dir, "run-log.jsonl");
  const plan = join(PROJECT_ROOT, "night/bugs/B002/film-plan.json");
  writeFileSync(file, [
    line({ time: "2026-12-22T00:00:00.000Z", pid: 41, step: "night", result: "start", data: {} }),
    line({ time: "2026-12-22T00:01:00.000Z", pid: 41, step: "find", result: "new", bug: "B001", data: { rule: "stuck", seed: 1, night: 1, style: "careful" } }),
    line({ time: "2026-12-22T00:01:30.000Z", pid: 41, step: "find", result: "new", bug: "B002", data: { rule: "jump", seed: 2, night: 1, style: "careful" } }),
    line({ time: "2026-12-22T00:02:00.000Z", pid: 51, step: "film", result: "made", bug: "B001", data: { name: "B001", clip: join(PROJECT_ROOT, "night/film/B001-clip.mp4") } }),
    line({ time: "2026-12-22T00:02:30.000Z", pid: 41, step: "film", result: "failed", bug: "B002", data: { file: plan } }),
  ].join(""));
  const r = buildReport(readLog(file));
  assert.match(rowOf(r, "B001"), /\| night\/film\/B001-clip\.mp4 \|$/);
  assert.match(rowOf(r, "B002"), /\| not filmed \(failed: night\/bugs\/B002\/film-plan\.json\) \|$/);
  assert.match(r, /- B002: the film was not made \(failed: night\/bugs\/B002\/film-plan\.json\)/);
  assert.ok(!r.includes(PROJECT_ROOT), "no absolute project path in the report");
});

test("a run that crashed and was not restarted says so", () => {
  const dir = scratch();
  const file = join(dir, "run-log.jsonl");
  writeFileSync(file, line({ time: "2026-12-22T00:00:00.000Z", pid: 3, step: "night", result: "start", data: {} }) + line({ time: "2026-12-22T00:05:00.000Z", pid: 3, step: "night", result: "crashed", data: { error: "disk full" } }));
  assert.match(buildReport(readLog(file)), /- End: crashed at 2026-12-22T00:05:00\.000Z: disk full\n- Length: 5m 00s\n/);
});

test("an empty log, or none at all, gives a short report", () => {
  const dir = scratch();
  const file = join(dir, "run-log.jsonl");
  const missing = buildReport(readLog(file));
  writeFileSync(file, "");
  assert.equal(buildReport(readLog(file)), missing);
  assert.equal(missing, "# Night report\n\nBuilt from night/run-log.jsonl only.\n\nThe log has no entries.\n");
});

test("a cut-off last line is skipped and named, and the rest reads as before", () => {
  const dir = scratch();
  const file = join(dir, "run-log.jsonl");
  copyFileSync(SAMPLE, file);
  appendFileSync(file, '{"time":"2026-12-21T23:00:06.000Z","pid":4100,"step":"fi');
  const whole = buildReport(readLog(SAMPLE));
  const cut = buildReport(readLog(file));
  assert.match(cut, /- 1 cut-off log line was skipped; what it said is not in this report\.\n/);
  assert.equal(cut.replace(/- 1 cut-off log line was skipped; what it said is not in this report\.\n/, ""), whole);
  writeFileSync(file, '{"time":"2026-12-21T23:00:06.000Z"');
  assert.match(buildReport(readLog(file)), /The log has no entries\. 1 cut-off line was skipped\./);
});

test("npm run report writes the report from the log it is given", () => {
  const dir = scratch();
  const out = join(dir, "REPORT.md");
  const r = spawnSync(process.execPath, ["src/cli/report.ts", "--log", SAMPLE, "--out", out], { cwd: PROJECT_ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(out, "utf8"), buildReport(readLog(SAMPLE)));
});
