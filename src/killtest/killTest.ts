import { existsSync, readFileSync } from "node:fs";
import type { LogEntry } from "../log/runLog.ts";
import {
  FINAL_RESULTS, type Scratch, commitsFor, entriesOf, makeScratch, nightBranch, startNight, stopChild, waitForLog, worktreesLeft,
} from "./scenario.ts";

export interface KillTestOptions {
  real: boolean;
  print: (line: string) => void;
  /** Put into the night's environment; it must not reach the Fixer. */
  secret?: string;
}

export interface KillTestReport {
  scratch: Scratch;
  bug: string;
  firstPid: number;
  secondPid: number;
  checks: Record<string, boolean>;
  /** Steps the second process ran for the bug, in order. */
  stepsAfterRestart: string[];
  commits: number;
  fixerEnv: string[][];
}

const time = (e: LogEntry): string => e.time.slice(11, 19);
const fmt = (e: LogEntry): string =>
  `${time(e)}  pid ${e.pid}  ${e.step} ${e.result}${e.bug ? ` ${e.bug}` : ""}${e.session ? `  session ${e.session}` : ""}`;

const QUIET = new Set(["heartbeat", "find"]);

function shower(print: (l: string) => void): (e: LogEntry) => void {
  return (e) => {
    if (!QUIET.has(e.step)) print(`  ${fmt(e)}`);
  };
}

function fixerEnvs(s: Scratch): string[][] {
  if (!existsSync(s.envFile)) return [];
  return readFileSync(s.envFile, "utf8").trim().split("\n").filter(Boolean).map((l) => (JSON.parse(l) as { env: string[] }).env);
}

function judge(r: Omit<KillTestReport, "checks">, entries: readonly LogEntry[]): Record<string, boolean> {
  const pids = new Set(entries.map((e) => e.pid));
  const resume = entries.find((e) => e.pid === r.secondPid && e.step === "bug" && e.bug === r.bug);
  return {
    "the log shows both process ids": pids.has(r.firstPid) && pids.has(r.secondPid),
    "the restart continued at fix": resume?.result === "resume" && resume.data?.at === "fix",
    "shrink and referee did not run again": !r.stepsAfterRestart.some((s) => s.startsWith("shrink") || s.startsWith("referee")),
    "fix ran again after the restart": r.stepsAfterRestart.includes("fix start"),
    "exactly one commit for the bug": r.commits === 1,
    "no worktree left behind": worktreesLeft(r.scratch).length === 0,
  };
}

/**
 * Start the night, kill -9 it while the bug is in "fix", start it again with the
 * same command, and check it continues at "fix" and commits once.
 */
export async function killTest(o: KillTestOptions): Promise<KillTestReport> {
  const s = makeScratch({ real: o.real, script: ["sleep", "fix"] });
  const env = { ...process.env, ...(o.secret ? { ANP_FAKE_SECRET: o.secret } : {}) };
  const show = shower(o.print);
  const seen = { n: 0 };
  o.print(`scratch folder: ${s.dir}`);
  o.print(`start: node src/cli/night.ts --hours 1 --settings ${s.settingsFile}`);
  const first = startNight(s, env);
  const fixStart = await waitForLog(s, (e) => e.step === "fix" && e.result === "start", 120_000, show, seen);
  await new Promise((r) => setTimeout(r, o.real ? 20_000 : 1_500)); // the Fixer is at work
  o.print(`kill -9 ${first.pid} while ${fixStart.bug} is in "fix"`);
  await stopChild(first, "SIGKILL");
  o.print("start again with the same command");
  const second = startNight(s, env);
  const bug = fixStart.bug!;
  const done = (e: LogEntry) => e.pid === second.pid && e.step === "bug" && e.bug === bug && FINAL_RESULTS.has(e.result);
  await waitForLog(s, done, o.real ? 30 * 60_000 : 120_000, show, seen);
  await stopChild(second, "SIGTERM");
  await waitForLog(s, () => true, 1000, show, seen).catch(() => undefined);
  const entries = entriesOf(s);
  const stepsAfterRestart = entries.filter((e) => e.pid === second.pid && e.bug === bug && e.step !== "find").map((e) => `${e.step} ${e.result}`);
  const partial = { scratch: s, bug, firstPid: first.pid!, secondPid: second.pid!, stepsAfterRestart, commits: commitsFor(s, nightBranch(entries), bug), fixerEnv: fixerEnvs(s) };
  return { ...partial, checks: judge(partial, entries) };
}
