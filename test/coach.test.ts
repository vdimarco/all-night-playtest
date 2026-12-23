import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ModelProvider, ModelRequest } from "@future-agi/omega-core";
import { COACH_SCHEMA, checkCoachAnswer } from "../src/coach/answer.ts";
import { type Coach, type CoachInput, agentCoach } from "../src/coach/coach.ts";
import { CoachLoop } from "../src/coach/loop.ts";
import { nightsWithoutNews } from "../src/coach/stats.ts";
import { coachStylesFile, loadCoachStyles } from "../src/coach/store.ts";
import { BugQueue } from "../src/bugs/queue.ts";
import { type LogEntry, appendLog, readLog } from "../src/log/runLog.ts";
import { runFiles } from "../src/night/files.ts";
import { Players, taskAt } from "../src/night/players.ts";
import { DEFAULT_COACH } from "../src/night/settings.ts";
import { perStyle } from "../src/night/players.ts";
import { nightsByStyle } from "../src/night/styleNights.ts";
import { STYLES, type Style } from "../src/players/settings.ts";
import { PROJECT_ROOT } from "../src/safety/paths.ts";
import type { ScanTask } from "../src/scan/types.ts";

function scratch(): string {
  const base = join(PROJECT_ROOT, "night/.tmp");
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, "coach-"));
}

/** A fake model: answers from a list, and keeps what it was asked. No test calls a real model. */
function fakeProvider(answers: string[]): ModelProvider & { asked: ModelRequest[] } {
  const asked: ModelRequest[] = [];
  return {
    id: "fake-coach", supports: ["text"], asked,
    generate: async (req) => {
      asked.push(req);
      const a = answers.shift();
      if (a === undefined) throw new Error("no more answers");
      return { content: a };
    },
  };
}

const GOOD_SETTINGS = { ...STYLES["on-foot"]!, exitRate: 0.6, wallExitShare: 1, walkToWallShare: 0.9 };
const answer = (over: Record<string, unknown> = {}, settings: Record<string, unknown> = GOOD_SETTINGS): string =>
  JSON.stringify({ name: "wall-hugger", reason: "It gets out against walls far more often than on-foot does.", settings, ...over });

const INPUT: CoachInput = {
  styles: [{ name: "careful", nights: 96, findings: { "inside-building": 0 }, settings: STYLES.careful! }],
  silent: ["inside-building", "stuck"],
  harder: false,
};

const lastText = (req: ModelRequest): string => {
  const c = req.messages.at(-1)!.content;
  return typeof c === "string" ? c : JSON.stringify(c);
};

test("good settings become a new style; the Coach runs with no tools and sees the ranges and the silent rules", async () => {
  const p = fakeProvider([answer()]);
  const out = await agentCoach(p).write(INPUT);
  assert.equal(out.style?.name, "wall-hugger");
  assert.deepEqual(out.style?.settings, GOOD_SETTINGS);
  assert.deepEqual(out.rejected, []);
  assert.equal(p.asked.length, 1);
  assert.equal(p.asked[0]!.tools.length, 0, "no tools offered");
  const all = p.asked[0]!.messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
  assert.match(all, /"cruise":\{"type":"number","minimum":4,"maximum":34/, "the schema with its ranges");
  assert.match(all, /- careful: 96 nights; findings: inside-building 0/);
  assert.match(all, /Rules that have found nothing:\n- inside-building/);
  assert.match(all, /a style unlike the ones so far/);
});

test("when no bugs are left the Coach is told to write a harder style", async () => {
  const p = fakeProvider([answer()]);
  await agentCoach(p).write({ ...INPUT, harder: true });
  assert.match(lastText(p.asked[0]!), /Write a harder style than any so far/);
});

test("each kind of bad settings is rejected, not repaired", () => {
  const taken = new Set(["careful"]);
  const errorsOf = (text: string): string[] => {
    const c = checkCoachAnswer(text, taken);
    assert.equal(c.style, null, text);
    return c.errors;
  };
  assert.deepEqual(errorsOf(answer({}, { ...GOOD_SETTINGS, teleport: 1 })), ["unknown setting teleport"]);
  assert.deepEqual(errorsOf(answer({ extra: true })), ["unknown field extra"]);
  const { aim: _aim, ...noAim } = GOOD_SETTINGS;
  assert.deepEqual(errorsOf(answer({}, noAim)), ["aim must be a number"]);
  assert.deepEqual(errorsOf(JSON.stringify({ name: "x", settings: GOOD_SETTINGS })), ["missing field reason", "reason must be a sentence"]);
  assert.deepEqual(errorsOf(answer({}, { ...GOOD_SETTINGS, cruise: "fast" })), ["cruise must be a number"]);
  assert.deepEqual(errorsOf(answer({}, { ...GOOD_SETTINGS, cruise: "20" })), ["cruise must be a number"]);
  assert.deepEqual(errorsOf(answer({}, { ...GOOD_SETTINGS, cruise: 35 })), ["cruise must be between 4 and 34, got 35"]);
  assert.deepEqual(errorsOf(answer({}, { ...GOOD_SETTINGS, aim: -0.1 })), ["aim must be between 0 and 1, got -0.1"]);
  assert.deepEqual(errorsOf(answer({}, { ...GOOD_SETTINGS, walkMin: 9, walkMax: 3 })), ["walkMin must not be above walkMax"]);
  assert.deepEqual(errorsOf(answer({ name: "careful" })), ["name careful is already a style"]);
  assert.deepEqual(errorsOf(answer({ name: "Wall Hugger" })), ["name must match ^[a-z][a-z0-9-]{0,39}$"]);
  assert.deepEqual(errorsOf(answer({ name: 7 })), ["name must match ^[a-z][a-z0-9-]{0,39}$"]);
  assert.deepEqual(errorsOf(answer({ reason: "One. Two." })), ["reason must be one sentence"]);
  assert.deepEqual(errorsOf("[]"), ["the answer must be one JSON object"]);
  assert.equal(checkCoachAnswer(`\`\`\`json\n${answer()}\n\`\`\``, taken).style?.name, "wall-hugger", "a code fence round the JSON is allowed");
});

test("the Coach's reason: one short sentence asked for, up to 1,000 characters accepted and cut to 200 at a word end", () => {
  const taken = new Set<string>();
  const long = `It ${"gets out against walls ".repeat(20).trim()}.`;
  assert.ok(long.length > 200 && long.length < 1000);
  const reason = checkCoachAnswer(answer({ reason: long }), taken).style!.reason;
  assert.ok(reason.length <= 200, `${reason.length}`);
  assert.ok(reason.endsWith("…"), reason);
  const body = reason.slice(0, -1);
  assert.ok(long.startsWith(body) && long[body.length] === " ", "cut at a word end");
  const short = "It gets out against walls far more often than on-foot does.";
  assert.equal(checkCoachAnswer(answer({ reason: short }), taken).style!.reason, short, "a short reason is kept whole");
  assert.deepEqual(checkCoachAnswer(answer({ reason: `${"x ".repeat(500)}y` }), taken).errors, ["reason must be one short sentence, at most 25 words"]);
  assert.match(JSON.stringify(COACH_SCHEMA.properties.reason), /at most 25 words/);
});

test("code in place of settings is rejected", () => {
  const code = "export function play(world) {\n  return { throttle: 1, steer: Math.sin(world.t) };\n}";
  assert.match(checkCoachAnswer(code, new Set()).errors[0]!, /not one JSON object.*never code/);
  assert.deepEqual(checkCoachAnswer(answer({ settings: "(w) => ({ aim: 1 })" }), new Set()).errors, ["settings must be an object"]);
  assert.deepEqual(checkCoachAnswer(answer({}, { ...GOOD_SETTINGS, aim: "Math.random()" }), new Set()).errors, ["aim must be a number"]);
});

test("a rejected answer is asked again once with its errors; a second miss keeps the current styles", async () => {
  const p = fakeProvider([answer({}, { ...GOOD_SETTINGS, cruise: 99 }), answer()]);
  const out = await agentCoach(p).write(INPUT);
  assert.equal(out.style?.name, "wall-hugger");
  assert.equal(out.rejected.length, 1);
  assert.match(lastText(p.asked[1]!), /rejected:\n- cruise must be between 4 and 34, got 99/);
  const q = fakeProvider(["function style() {}", answer({}, { ...GOOD_SETTINGS, oops: 1 })]);
  const kept = await agentCoach(q).write(INPUT);
  assert.equal(kept.style, null);
  assert.equal(q.asked.length, 2, "asked again only once");
  assert.equal(kept.rejected.length, 2);
  const huge = `${"z".repeat(400)}`;
  const cut = await agentCoach(fakeProvider([huge, huge])).write(INPUT);
  assert.equal(cut.rejected[0]!.answer, "z".repeat(300), "the first 300 characters of a rejected answer are kept for the log");
  await assert.rejects(agentCoach(fakeProvider([])).write(INPUT), /no more answers/, "a failed call is no Coach answer");
});

const NIGHT = { startIndex: 0, date: "2026-12-22", endsAt: "2099-01-01T00:00:00.000Z" };
const PLAYERS = { workers: 1, batch: 4, firstSeed: 1, nights: [1, 4], styles: ["careful", "clumsy"], maxNights: null };

function loopFor(dir: string, coach: Coach, over: { addStyle?: (s: Style) => void; afterNights?: number; perNight?: number } = {}): CoachLoop {
  const files = runFiles(dir);
  return new CoachLoop({
    settings: { ...DEFAULT_COACH, afterNights: over.afterNights ?? 8, perNight: over.perNight ?? 1 },
    coach, log: files.log, store: coachStylesFile(dir), night: NIGHT, builtIns: PLAYERS.styles, saved: [],
    addStyle: over.addStyle ?? (() => {}), noBugsLeft: () => true, pollMs: 1,
  });
}

const playLine = (log: string, from: number, tasks: ScanTask[]): LogEntry =>
  appendLog(log, { step: "play", result: "batch", data: { from, next: from + tasks.length, nights: tasks.length, perStyle: perStyle(tasks), findings: 0 } });

test("the Coach is asked after the set nights with no new bug, at most the set times a night; rejections are logged", async () => {
  const dir = scratch();
  const log = runFiles(dir).log;
  appendLog(log, { step: "night", result: "start", data: { date: NIGHT.date, endsAt: NIGHT.endsAt } });
  const p = fakeProvider(["not json", "still not json"]);
  const loop = loopFor(dir, agentCoach(p), { afterNights: 8, perNight: 1 });
  appendLog(log, { step: "play", result: "batch", data: { from: 0, next: 6 } });
  assert.equal(loop.due(), false, "6 nights are not enough");
  appendLog(log, { step: "find", result: "new", bug: "B001", data: { key: "stuck:x:careful", style: "careful" } });
  appendLog(log, { step: "play", result: "batch", data: { from: 6, next: 12 } });
  assert.equal(nightsWithoutNews(readLog(log).entries), 6, "counted from the new bug");
  appendLog(log, { step: "play", result: "batch", data: { from: 12, next: 14 } });
  assert.equal(loop.due(), true);
  await loop.turn(new AbortController().signal);
  const lines = readLog(log).entries.filter((e) => e.step === "coach");
  assert.deepEqual(lines.map((e) => e.result), ["start", "rejected", "rejected", "kept"]);
  assert.equal(lines[0]!.data?.harder, true);
  assert.deepEqual(lines[1]!.data?.errors, ["the answer is not one JSON object: write settings as JSON, never code"]);
  appendLog(log, { step: "play", result: "batch", data: { from: 14, next: 40 } });
  assert.equal(loop.due(), false, "at most once a night");
});

test("a failed Coach call is logged, does not count toward perNight, and is tried again after a wait", async () => {
  const dir = scratch();
  const log = runFiles(dir).log;
  appendLog(log, { step: "night", result: "start", data: { date: NIGHT.date, endsAt: NIGHT.endsAt } });
  appendLog(log, { step: "play", result: "batch", data: { from: 0, next: 20 } });
  const p = fakeProvider([]);
  const loop = loopFor(dir, agentCoach(p), { afterNights: 8, perNight: 1 });
  assert.equal(loop.due(), true);
  const t0 = Date.now();
  assert.equal(await loop.turn(new AbortController().signal), null);
  const failed = readLog(log).entries.findLast((e) => e.step === "coach")!;
  assert.equal(failed.result, "unavailable");
  assert.match(String(failed.data?.error), /no more answers/);
  assert.equal(failed.data?.waitSeconds, 60);
  assert.ok(loop.retryAt >= t0 + 59_000);
  assert.equal(loop.due(), false, "not again before the wait");
  assert.equal(nightsWithoutNews(readLog(log).entries), 20, "a failed call is not a Coach run");
  loop.retryAt = 0;
  assert.equal(loop.due(), true, "the failed call did not use up perNight");
  for (let k = 0; k < 2; k++) {
    await loop.turn(new AbortController().signal);
    loop.retryAt = 0;
  }
  const third = readLog(log).entries.findLast((e) => e.step === "coach")!;
  assert.deepEqual([third.data?.inARow, third.data?.waitSeconds], [3, 600]);
  assert.match(String(third.data?.note), /waiting 10 minutes/);
  p.generate = async () => ({ content: answer() });
  assert.equal((await loop.turn(new AbortController().signal))?.style?.name, "wall-hugger");
  assert.equal(loop.due(), false, "a real run counts toward perNight");
});

test("a failing or slow Coach never stops the Players", async () => {
  const dir = scratch();
  const files = runFiles(dir);
  appendLog(files.log, { step: "play", result: "batch", data: { from: 0, next: 100 } });
  const throwing: Coach = { write: async () => { throw new Error("the Coach blew up"); } };
  const stop = new AbortController();
  await loopFor(dir, throwing).run(Date.now() + 5_000, stop.signal, () => readLog(files.log).entries.some((e) => e.result === "unavailable"));
  assert.match(String(readLog(files.log).entries.find((e) => e.step === "coach" && e.result === "unavailable")?.data?.error), /blew up/);

  const slowDir = scratch();
  appendLog(runFiles(slowDir).log, { step: "play", result: "batch", data: { from: 0, next: 100 } });
  const slow: Coach = { write: () => new Promise(() => {}) };
  const queue = new BugQueue({ filePath: runFiles(slowDir).queue, logPath: runFiles(slowDir).log });
  const players = new Players({ settings: { ...PLAYERS, maxNights: 12 }, files: runFiles(slowDir), gameDir: slowDir, queue, start: 0 });
  players.playBatchFn = async (tasks) => {
    await new Promise((r) => setTimeout(r, 5));
    players.played += tasks.length;
  };
  const night = new AbortController();
  const stopCoach = loopFor(slowDir, slow).start(Date.now() + 60_000, night.signal, () => players.done);
  await players.run(Date.now() + 10_000, night.signal);
  assert.equal(players.played, 12, "the Players played every batch while the Coach hung");
  const t0 = Date.now();
  await stopCoach();
  assert.ok(Date.now() - t0 < 1000, "the night does not wait for the slow Coach");
  queue.close();
});

test("the styles take turns as before, and each style counts its own seeds", () => {
  const dir = scratch();
  const files = runFiles(dir);
  const queue = new BugQueue({ filePath: files.queue, logPath: files.log });
  const p = new Players({ settings: { ...PLAYERS, batch: 8, maxNights: 8 }, files, gameDir: dir, queue, start: 0 });
  const seen: ScanTask[] = [];
  p.playBatchFn = async (tasks) => {
    seen.push(...tasks);
    p.played += tasks.length;
  };
  return p.run(Date.now() + 10_000, new AbortController().signal).then(() => {
    assert.deepEqual(seen.map(({ seed, night, style }) => ({ seed, night, style })), Array.from({ length: 8 }, (_, k) => taskAt(PLAYERS, k)));
    assert.deepEqual([...nightsByStyle([{ time: "", pid: 1, step: "play", result: "batch", data: { from: 0, next: 5 } }], PLAYERS.styles)], [["careful", 3], ["clumsy", 2]], "old lines without styles");
    queue.close();
  });
});

test("a restart keeps the new style and goes on with new seeds for it", async () => {
  const dir = scratch();
  const files = runFiles(dir);
  appendLog(files.log, { step: "night", result: "start", data: { date: NIGHT.date, endsAt: NIGHT.endsAt } });
  appendLog(files.log, { step: "play", result: "batch", data: { from: 0, next: 8, perStyle: { careful: 4, clumsy: 4 } } });
  const queue = new BugQueue({ filePath: files.queue, logPath: files.log });
  const first = new Players({ settings: { ...PLAYERS, maxNights: 14 }, files, gameDir: dir, queue, start: 8, byStyle: nightsByStyle(readLog(files.log).entries, PLAYERS.styles) });
  const loop = loopFor(dir, agentCoach(fakeProvider([answer()])), { addStyle: (s) => first.addStyle(s) });
  const out = await loop.turn(new AbortController().signal);
  assert.equal(out?.style?.name, "wall-hugger");
  assert.equal(readLog(files.log).entries.at(-1)?.result, "style");
  const played: ScanTask[] = [];
  const fake = (p: Players) => async (tasks: ScanTask[]) => {
    played.push(...tasks);
    playLine(files.log, p.played, tasks);
    p.played += tasks.length;
  };
  first.playBatchFn = fake(first);
  await first.run(Date.now() + 10_000, new AbortController().signal);
  const before = played.filter((t) => t.style === "wall-hugger");
  assert.ok(before.length >= 2, "the new style is played along with the built-in ones");
  assert.deepEqual(before[0]!.settings, GOOD_SETTINGS);

  // Restart: a new process reads the store and the log.
  const stored = loadCoachStyles(coachStylesFile(dir));
  assert.deepEqual(stored.styles.map((s) => s.name), ["wall-hugger"]);
  assert.ok(JSON.parse(readFileSync(coachStylesFile(dir), "utf8")).styles[0].reason);
  const entries = readLog(files.log).entries;
  const again = new Players({
    settings: { ...PLAYERS, maxNights: 26 }, files, gameDir: dir, queue, start: 14,
    extraStyles: stored.styles, byStyle: nightsByStyle(entries, PLAYERS.styles),
  });
  played.length = 0;
  again.playBatchFn = fake(again);
  await again.run(Date.now() + 10_000, new AbortController().signal);
  const after = played.filter((t) => t.style === "wall-hugger");
  assert.ok(after.length >= 2, "still played after the restart");
  const key = (t: ScanTask) => `${t.seed}/${t.night}`;
  for (const t of after) assert.ok(!before.some((b) => key(b) === key(t)), `seed ${key(t)} not played twice by the style`);
  const all = readLog(files.log).entries;
  const counts = nightsByStyle(all, PLAYERS.styles);
  assert.equal(counts.get("wall-hugger"), before.length + after.length);
  queue.close();
});
