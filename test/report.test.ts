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
  assert.match(r, /\| 4100 \| 2026-12-21T22:00:00\.000Z \| 2026-12-21T23:00:05\.000Z \| stopped \(nothing-left\) \|/);
  assert.match(r, /- Total: 8\n- careful: 2\n- clumsy: 2\n- on-foot: 2\n- random: 2\n/);
  assert.match(r, /\| inside-building \| 2 \| 1 \|/);
  assert.match(r, /\| jump \| 1 \| 1 \|/);
});

test("the sample log: one row per bug, rejected and unfixed ones as plain as the fixed one", () => {
  const r = buildReport(readLog(SAMPLE));
  assert.match(r, /4 bugs: 1 fixed, 1 rejected, 1 not-a-bug, 1 NOT FIXED \(open, never worked on\)\./);
  const b1 = rowOf(r, "B001");
  assert.match(b1, /\| fixed \| inside-building \| seed 1, night 1, careful; found 2× \| 4\.1 s: inside the hall for 4\.1 s \|/);
  assert.match(b1, /bug: people cannot walk through walls/);
  assert.match(b1, /B001-r1 attempt 1: done, session tir-aaa111, 409 s/);
  assert.match(b1, /accepted: all 9 checks passed; SonarQube was NOT checked \[files\.ok=true, replay\.ok=true, replay\.seconds=0, sonar\.ok=true, sonar\.result=not checked, sonar=not checked\]/);
  assert.doesNotMatch(b1, /files\.ms|totalMs/);
  assert.match(b1, /0123456789abcdef0123456789abcdef01234567 \| not filmed \(planned: night\/bugs\/B001\/film-plan\.json\) \|$/);
  const b2 = rowOf(r, "B002");
  assert.match(b2, /\| rejected \| jump \|/);
  assert.match(b2, /B002-r2 attempt 2: unavailable, session tir-ccc333, 59 s; B002-r3 attempt 2: done, session tir-ccc333, 180 s/);
  assert.match(b2, /rejected: replay: the recording still breaks the rule \[files\.ok=true, replay\.ok=false\]; rejected: files:/);
  assert.match(b2, /\| none \| none \|$/);
  assert.match(rowOf(r, "B003"), /\| not-a-bug \| stuck \|.*intended: the gate is closed at night on purpose \| none \| not judged \|/);
  assert.match(rowOf(r, "B004"), /\| NOT FIXED \(open, never worked on\) \| overlap \|.*2 s: two people in one place for 2 s \(before shrinking\) \| not asked \| none \| not judged \| none \| none \|$/);
});

test("the sample log: the cap, a usage limit, what was rejected and what was not checked", () => {
  const r = buildReport(readLog(SAMPLE));
  assert.match(r, /- night of 2026-12-21: Fixer runs 4 of 25; cap not reached; provider not there 1 times, 1 of them a usage limit/);
  assert.match(r, /- B002: the Judge rejected the fix: replay: the recording still breaks the rule/);
  assert.match(r, /- B003: the Referee said intended: the gate is closed at night on purpose/);
  assert.match(r, /- B001: SonarQube was not checked on the fix \(accepted\)/);
  assert.match(r, /- B001: the film was not made \(planned\)/);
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
  assert.match(r, /\| 11 \| 2026-12-22T00:00:00\.000Z \| 2026-12-22T00:03:00\.000Z \| crashed \|/);
  assert.match(r, /\| 12 \| 2026-12-22T00:10:00\.000Z \| 2026-12-22T00:11:00\.000Z \| no stop line \|/);
  assert.match(r, /Fixer runs 1 \(cap not in the log\)/, "a cap that is not in the log is not made up");
  assert.match(r, /B001-r1 attempt 1: no end line/);
  assert.match(r, /- B001: Fixer run B001-r1 has no end line/);
  assert.match(r, /\| B001 \| NOT FIXED \(open, never worked on\) \| stuck \| not in the log \| not in the log \|/);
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
