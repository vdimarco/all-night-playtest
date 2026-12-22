import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadGame } from "../src/game/loader.ts";
import { STYLE_NAMES, styleByName } from "../src/players/settings.ts";
import { parseRecording } from "../src/record/recording.ts";
import { playNight, replay } from "../src/run/night.ts";
import { searchVariants } from "../src/run/search.ts";

/** The game clone. CI fetches it with `npm run fetch-game` before the tests. */
const GAME = resolve(import.meta.dirname, "../night/game");
if (!existsSync(join(GAME, "src/sim/game.ts"))) throw new Error(`no game at ${GAME}; run npm run fetch-game first`);
const game = await loadGame(GAME);

test("the loader bundles the game at the pinned commit", () => {
  assert.equal(game.commit, "1df3b88");
  assert.equal(typeof game.module.Game, "function");
});

test("every style plays a night, and replaying its recording gives the same hashes and findings", () => {
  for (const name of STYLE_NAMES) {
    const played = playNight(game, { seed: 2, night: 1, style: styleByName(name) });
    const rec = parseRecording(JSON.stringify(played.recording));
    const again = replay(rec, game);
    assert.ok(played.steps > 0, name);
    assert.deepEqual(again.hashes, played.hashes, name);
    assert.deepEqual(again.findings, played.findings, name);
    assert.equal(again.endPhase, played.endPhase, name);
  }
});

test("each style's numbers are its own: the same options give the same recording", () => {
  const a = playNight(game, { seed: 3, night: 2, style: styleByName("clumsy"), variant: 5 });
  const b = playNight(game, { seed: 3, night: 2, style: styleByName("clumsy"), variant: 5 });
  assert.deepEqual(a.recording, b.recording);
  const c = playNight(game, { seed: 3, night: 2, style: styleByName("clumsy"), variant: 6 });
  assert.notDeepEqual(c.recording.inputs, a.recording.inputs);
});

test("the on-foot style gets out and back in", () => {
  const r = playNight(game, { seed: 4, night: 1, style: styleByName("on-foot") });
  const exits = r.recording.inputs.filter((run) => run[5] === 1).length;
  assert.ok(exits >= 2, `only ${exits} exit taps`);
});

test("known case: on seed 4, night 1 a person ends up inside a building, and a replay finds it again", async (t) => {
  const found = searchVariants(game, { seed: 4, night: 1, style: "on-foot", variant: 0, tries: 400, want: "inside-building:person" });
  assert.ok(found, "no on-foot variant put a person inside a building on seed 4, night 1");
  const finding = found.result.findings.find((f) => f.rule === "inside-building" && f.who === "person");
  assert.ok(finding);
  t.diagnostic(`variant ${found.variant}: ${JSON.stringify(finding)}`);

  // Through a file, as the replay command does.
  const dir = await mkdtemp(join(tmpdir(), "anp-rec-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "known.json");
  await writeFile(file, JSON.stringify(found.result.recording));
  const again = replay(parseRecording(await readFile(file, "utf8")), game);
  assert.deepEqual(again.findings, found.result.findings);
  assert.deepEqual(again.hashes, found.result.hashes);
  assert.ok(again.findings.some((f) => f.rule === "inside-building" && f.who === "person" && f.step === finding.step));
});
