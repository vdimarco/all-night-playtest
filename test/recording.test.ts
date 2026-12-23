import { test } from "node:test";
import assert from "node:assert/strict";
import { FORMAT_VERSION, InputRecorder, MATHS_VERSION, expandInputs, normalizeInput, parseRecording, roundAxis } from "../src/record/recording.ts";
import { STYLE_NAMES, styleByName, validateSettings } from "../src/players/settings.ts";
import { parseList } from "../src/cli/args.ts";

const idle = { throttle: 0, steer: 0, handbrake: false, swap: false, exit: false };

test("axes are rounded and clamped before use, with no -0", () => {
  assert.equal(roundAxis(0.123456), 0.12);
  assert.equal(roundAxis(1.7), 1);
  assert.equal(roundAxis(-3), -1);
  assert.ok(Object.is(roundAxis(-0.001), 0));
  assert.deepEqual(normalizeInput({ throttle: 0.555, steer: -0.444, handbrake: false, swap: false }), { ...idle, throttle: 0.56, steer: -0.44 });
});

test("inputs run-length encode and expand back to the same list", () => {
  const played = [idle, idle, { ...idle, throttle: 1 }, { ...idle, exit: true }, idle, idle, idle];
  const rec = new InputRecorder();
  for (const i of played) rec.push(normalizeInput(i));
  assert.equal(rec.steps, 7);
  assert.equal(rec.runs.length, 4);
  assert.deepEqual([...expandInputs(rec.runs)], played);
});

test("parseRecording rejects a file whose runs do not add up or hold unrounded axes", () => {
  const good = {
    format: FORMAT_VERSION, maths: MATHS_VERSION, gameCommit: "abc1234", seed: 1, night: 1, jobIndex: 0, dt: 1 / 60,
    style: styleByName("careful"), steps: 3, inputs: [[3, 0.5, 0, 0, 0, 0]],
  };
  assert.equal(parseRecording(JSON.stringify(good)).steps, 3);
  assert.throws(() => parseRecording(JSON.stringify({ ...good, steps: 4 })), /3 input steps/);
  assert.throws(() => parseRecording(JSON.stringify({ ...good, inputs: [[3, 0.555, 0, 0, 0, 0]] })), /not valid runs/);
  assert.throws(() => parseRecording(JSON.stringify({ ...good, format: 99 })), /format 99/);
  assert.throws(() => parseRecording(JSON.stringify({ ...good, format: 1 })), /format 1 .* no longer replays exactly/);
  assert.throws(() => parseRecording(JSON.stringify({ ...good, maths: "engine" })), /maths engine .* no longer replays/);
});

test("parseRecording builds the recording anew from the checked fields: equal values, nothing else kept", () => {
  const good = {
    format: FORMAT_VERSION, maths: MATHS_VERSION, gameCommit: "abc1234", seed: 12, night: 4, jobIndex: 3, dt: 1 / 60,
    style: styleByName("careful"), steps: 5, inputs: [[3, 0.5, -0.25, 1, 0, 0], [2, 0, 1, 0, 1, 1]],
  };
  const rec = parseRecording(JSON.stringify({ ...good, extra: "secret" }));
  assert.deepEqual(rec, good);
  assert.equal("extra" in rec, false);
  assert.equal(parseRecording(JSON.stringify({ ...good, gameCommit: "unknown" })).gameCommit, "unknown");
  assert.throws(() => parseRecording(JSON.stringify({ ...good, gameCommit: "ABC1234" })), /not a commit/);
  assert.throws(() => parseRecording(JSON.stringify({ ...good, style: { ...good.style, name: "Careful One" } })), /badly named/);
  assert.throws(() => parseRecording(JSON.stringify({ ...good, seed: "12" })), /seed is missing/);
});

test("every built-in style passes its own schema", () => {
  for (const name of STYLE_NAMES) assert.deepEqual(validateSettings(styleByName(name).settings), [], name);
});

test("the schema rejects missing, unknown, out-of-range and inconsistent settings", () => {
  const s = styleByName("careful").settings;
  assert.match(validateSettings({ ...s, aim: 2 }).join(), /aim must be between 0 and 1/);
  assert.match(validateSettings({ ...s, extra: 1 }).join(), /unknown setting extra/);
  const { cruise: _, ...missing } = s;
  assert.match(validateSettings(missing).join(), /cruise must be a number/);
  assert.match(validateSettings({ ...s, walkMin: 9, walkMax: 3 }).join(), /walkMin must not be above walkMax/);
  assert.match(validateSettings({ ...s, aim: Number.NaN }).join(), /aim must be a number/);
  assert.deepEqual(validateSettings([]), ["settings must be an object"]);
});

test("number lists and ranges parse", () => {
  assert.deepEqual(parseList("1-3,7"), [1, 2, 3, 7]);
  assert.throws(() => parseList("3-1"), /ends before/);
  assert.throws(() => parseList("x"), /not a number/);
});
