import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { STYLE_NAMES } from "../players/settings.ts";
import { scan } from "../scan/scan.ts";
import type { ScanResult } from "../scan/types.ts";
import { parseInteger, parseList, runMain } from "./args.ts";

const USAGE = `usage: npm run scan -- --game DIR --seeds 1-15 --nights 1 [--styles careful,clumsy,on-foot,random]
  [--workers 4] [--out-dir DIR]   save the recording of every night with findings`;

async function saveRecording(dir: string, r: ScanResult): Promise<string> {
  const file = join(dir, `s${r.task.seed}-n${r.task.night}-${r.task.style}.json`);
  await writeFile(file, `${JSON.stringify(r.recording)}\n`);
  return file;
}

async function main() {
  const { values } = parseArgs({
    options: {
      game: { type: "string" }, seeds: { type: "string" }, nights: { type: "string" }, styles: { type: "string" },
      workers: { type: "string" }, "out-dir": { type: "string" }, help: { type: "boolean" },
    },
  });
  if (values.help || !values.game || !values.seeds || !values.nights) throw new Error(USAGE);
  const styles = values.styles ? values.styles.split(",") : STYLE_NAMES;
  for (const s of styles) if (!STYLE_NAMES.includes(s)) throw new Error(`unknown style ${s}; known: ${STYLE_NAMES.join(", ")}`);
  const outDir = values["out-dir"];
  if (outDir) await mkdir(outDir, { recursive: true });
  const workers = parseInteger("workers", values.workers, 4);
  const summary = await scan({ checkout: values.game, seeds: parseList(values.seeds), nights: parseList(values.nights), styles, workers });
  for (const r of summary.results) {
    if (!r.findings.length) continue;
    const where = outDir ? ` -> ${await saveRecording(outDir, r)}` : "";
    const rules = [...new Set(r.findings.map((f) => f.rule))].join(", ");
    console.log(`seed ${r.task.seed} night ${r.task.night} ${r.task.style}: ${r.findings.length} findings (${rules})${where}`);
  }
  console.log(`nights: ${summary.nights} with ${workers} workers in ${summary.wallSeconds.toFixed(2)} s = ${summary.nightsPerSecond.toFixed(2)} nights/s`);
  console.log(`end phases: ${JSON.stringify(summary.endPhases)}`);
  console.log("findings per rule:");
  for (const [rule, n] of Object.entries(summary.perRule)) console.log(`  ${rule}: ${n}`);
}

runMain(main);
