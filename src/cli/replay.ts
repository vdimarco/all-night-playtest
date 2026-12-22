import { readFile } from "node:fs/promises";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { loadGame } from "../game/loader.ts";
import { parseRecording } from "../record/recording.ts";
import { replay } from "../run/night.ts";
import { runMain } from "./args.ts";
import { printFindings } from "./format.ts";

const USAGE = "usage: npm run replay -- FILE --game DIR";

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { game: { type: "string" }, help: { type: "boolean" } } });
  const file = positionals[0];
  if (values.help || !file || !values.game) throw new Error(USAGE);
  const rec = parseRecording(await readFile(file, "utf8"));
  const game = await loadGame(values.game);
  if (rec.gameCommit !== game.commit) console.log(`note: recorded on game ${rec.gameCommit}, replaying on ${game.commit}`);
  const first = replay(rec, game);
  const second = replay(rec, game);
  const same = isDeepStrictEqual(first.hashes, second.hashes) && isDeepStrictEqual(first.findings, second.findings);
  const last = first.hashes[first.hashes.length - 1];
  console.log(`seed ${rec.seed} night ${rec.night} style ${rec.style.name}: ${first.endPhase} after ${first.seconds.toFixed(2)} s, ${first.steps} steps`);
  console.log(`${first.hashes.length} state hashes, last ${last?.hash} at step ${last?.step}`);
  printFindings(first.findings);
  console.log(same ? "replayed twice: same hashes and findings" : "REPLAY DIFFERS between two runs (rule 7 broken)");
  if (!same) process.exitCode = 2;
}

runMain(main);
