import { parseArgs } from "node:util";
import { readLog } from "../log/runLog.ts";
import { writeFileDurable } from "../night/files.ts";
import { buildReport } from "../report/report.ts";
import { projectPath } from "../safety/paths.ts";
import { runMain } from "./args.ts";

const USAGE = `usage: npm run report -- [--log night/run-log.jsonl] [--out night/REPORT.md]
  build the report from the run log and nothing else`;

async function main() {
  const { values } = parseArgs({ options: { log: { type: "string" }, out: { type: "string" }, help: { type: "boolean" } } });
  if (values.help) throw new Error(USAGE);
  const log = projectPath(values.log ?? "night/run-log.jsonl", "--log");
  const out = projectPath(values.out ?? "night/REPORT.md", "--out");
  writeFileDurable(out, buildReport(readLog(log)));
  console.log(`wrote ${out}`);
}

runMain(main);
