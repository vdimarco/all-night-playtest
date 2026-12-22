import { parseArgs } from "node:util";
import { tallyBugs } from "../bugs/examples.ts";
import { readFound } from "../bugs/ingest.ts";
import { BugQueue } from "../bugs/queue.ts";
import { appendLog, readLog } from "../log/runLog.ts";
import { projectPath } from "../safety/paths.ts";
import { runMain } from "./args.ts";

const USAGE = `usage: npm run bugs -- --findings DIR/findings.jsonl [--queue night/queue.jsonl] [--log night/run-log.jsonl]
  queue every finding of a scan as a bug (one job per key) and print the jobs with their counts`;

function printTable(queue: BugQueue, logPath: string): void {
  const tally = tallyBugs(readLog(logPath).entries);
  console.log("| bug | key | found | best example |");
  console.log("|---|---|---:|---|");
  for (const job of queue.jobs()) {
    const bug = queue.numberOf(job.idempotencyKey);
    const t = tally.get(bug);
    const best = t ? `s${t.best.seed} n${t.best.night} at ${t.best.time} s (${t.best.x}, ${t.best.z}), ${t.best.steps} steps` : "";
    console.log(`| ${bug} | ${job.idempotencyKey} | ${t?.count ?? 0} | ${best} |`);
  }
}

async function main() {
  const { values } = parseArgs({
    options: { findings: { type: "string" }, queue: { type: "string" }, log: { type: "string" }, help: { type: "boolean" } },
  });
  if (values.help || !values.findings) throw new Error(USAGE);
  const logPath = projectPath(values.log ?? "night/run-log.jsonl", "--log");
  const queue = new BugQueue({ filePath: projectPath(values.queue ?? "night/queue.jsonl", "--queue"), logPath });
  const found = readFound(projectPath(values.findings, "--findings"));
  let fresh = 0;
  for (const f of found) if (queue.report(f).isNew) fresh++;
  const jobs = queue.jobs().length;
  appendLog(logPath, { step: "queue", result: "ok", data: { findings: found.length, newJobs: fresh, jobs } });
  printTable(queue, logPath);
  console.log(`${found.length} findings, ${fresh} new jobs, ${jobs} jobs in the queue`);
  queue.close();
}

runMain(main);
