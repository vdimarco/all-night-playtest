import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { loadGame } from "../game/loader.ts";
import { type Search, searchVariants } from "../run/search.ts";
import { projectPath } from "../safety/paths.ts";
import { parseInteger, runMain } from "./args.ts";
import { printFindings } from "./format.ts";

const USAGE = `usage: npm run play -- --game DIR --seed N --night N --style NAME --out FILE
  [--job N] [--variant N]           pick the job, or another stream of the player's random numbers
  [--want RULE[:WHO]] [--tries N]   try variants from --variant on until a finding matches (default 1 try)`;

async function main() {
  const { values } = parseArgs({
    options: {
      game: { type: "string" }, seed: { type: "string" }, night: { type: "string" }, style: { type: "string" },
      out: { type: "string" }, job: { type: "string" }, variant: { type: "string" }, want: { type: "string" },
      tries: { type: "string" }, help: { type: "boolean" },
    },
  });
  if (values.help || !values.game || !values.out || !values.style) throw new Error(USAGE);
  const game = await loadGame(values.game);
  const s: Search = {
    seed: parseInteger("seed", values.seed),
    night: parseInteger("night", values.night),
    style: values.style,
    variant: parseInteger("variant", values.variant, 0),
    tries: parseInteger("tries", values.tries, 1),
    ...(values.job === undefined ? {} : { job: parseInteger("job", values.job) }),
    ...(values.want === undefined ? {} : { want: values.want }),
  };
  const found = searchVariants(game, s);
  if (!found) throw new Error(`no finding matching ${s.want} in ${s.tries} tries from variant ${s.variant}`);
  const { result, variant } = found;
  await writeFile(projectPath(values.out, "--out"), `${JSON.stringify(result.recording)}\n`);
  console.log(`seed ${s.seed} night ${s.night} style ${s.style} variant ${variant} job ${result.recording.jobIndex}: ${result.endPhase} after ${result.seconds.toFixed(2)} s, ${result.steps} steps`);
  printFindings(result.findings);
  console.log(`recording: ${values.out}`);
}

runMain(main);
