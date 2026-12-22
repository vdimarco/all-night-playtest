import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { loadGame } from "../game/loader.ts";
import { parseRecording } from "../record/recording.ts";
import { replay } from "../run/night.ts";
import { matches } from "../run/search.ts";
import { DEFAULT_SHRINK_LIMITS, shrink } from "../shrink/shrink.ts";
import { projectPath } from "../safety/paths.ts";
import { parseInteger, runMain } from "./args.ts";
import { findingLine } from "./format.ts";

const USAGE = `usage: npm run shrink -- FILE --game DIR --out FILE [--want RULE[:WHO]]
  [--max-replays ${DEFAULT_SHRINK_LIMITS.maxReplays}] [--max-seconds ${DEFAULT_SHRINK_LIMITS.maxSeconds}]
  shrink the recording to the shortest one that gives the same finding (the first matching --want)`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      game: { type: "string" }, out: { type: "string" }, want: { type: "string" },
      "max-replays": { type: "string" }, "max-seconds": { type: "string" }, help: { type: "boolean" },
    },
  });
  const file = positionals[0];
  if (values.help || !file || !values.game || !values.out) throw new Error(USAGE);
  const rec = parseRecording(await readFile(projectPath(file, "recording"), "utf8"));
  const game = await loadGame(values.game);
  const want = replay(rec, game).findings.find((f) => matches(values.want, [f]));
  if (!want) throw new Error("the recording gives no matching finding");
  const r = shrink(rec, want, (x) => replay(x, game).findings, {
    maxReplays: parseInteger("max-replays", values["max-replays"], DEFAULT_SHRINK_LIMITS.maxReplays),
    maxSeconds: parseInteger("max-seconds", values["max-seconds"], DEFAULT_SHRINK_LIMITS.maxSeconds),
  });
  const out = projectPath(values.out, "--out");
  await writeFile(out, `${JSON.stringify(r.recording)}\n`);
  console.log(`before: ${findingLine(want)}`);
  console.log(`after:  ${findingLine(r.finding)}`);
  console.log(`steps ${r.stepsBefore} -> ${r.stepsAfter}, runs ${r.runsBefore} -> ${r.runsAfter}, ${r.replays} replays in ${r.seconds.toFixed(1)} s, stopped: ${r.stoppedBy}`);
  console.log(`recording: ${out}`);
}

runMain(main);
