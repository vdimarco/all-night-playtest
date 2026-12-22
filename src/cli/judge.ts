import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { loadGame } from "../game/loader.ts";
import { fullJudge } from "../judge/judge.ts";
import { GameRepo } from "../night/gameRepo.ts";
import { parseRecording } from "../record/recording.ts";
import { replay } from "../run/night.ts";
import { projectPath } from "../safety/paths.ts";
import { checkCommit } from "../safety/programs.ts";
import { parseInteger, runMain } from "./args.ts";

const USAGE = "usage: npm run judge -- --game DIR --worktree DIR --base SHA --recording FILE [--bug B001] [--workers 4] [--nights 200] [--variations 50]";

/** Judge one fix by hand: the worktree's changes against the base, with the recording's first finding on the base as the bug. */
async function main() {
  const { values: v } = parseArgs({ options: {
    game: { type: "string" }, worktree: { type: "string" }, base: { type: "string" }, recording: { type: "string" }, bug: { type: "string" },
    workers: { type: "string" }, nights: { type: "string" }, variations: { type: "string" }, help: { type: "boolean" },
  } });
  if (v.help || !v.game || !v.worktree || !v.base || !v.recording) throw new Error(USAGE);
  const repo = new GameRepo(v.game);
  const base = repo.sha(checkCommit(v.base));
  const recording = parseRecording(await readFile(projectPath(v.recording, "recording"), "utf8"));
  const finding = replay(recording, await loadGame(repo.dir)).findings[0];
  if (!finding) throw new Error("the recording breaks no rule on the game folder's checkout");
  const judge = fullJudge({ workers: parseInteger("workers", v.workers, 4), nights: parseInteger("nights", v.nights, 200), variations: parseInteger("variations", v.variations, 50) });
  const t0 = performance.now();
  const verdict = await judge.judge({ bug: v.bug ?? "B000", repo, base, worktree: projectPath(v.worktree, "worktree"), recording, finding, scratch: projectPath("night/.tmp/judge", "scratch") });
  for (const [k, val] of Object.entries(verdict.checks)) console.log(`  ${k}: ${val}`);
  console.log(`${verdict.accepted ? "ACCEPTED" : "REJECTED"}: ${verdict.reason}`);
  console.log(`judge took ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}

runMain(main);
