import { execFile } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { fixerEnv } from "../night/fixer.ts";

const run = promisify(execFile);

/** The game's tests and typecheck get the same short environment as the Fixer. */
const env = (): Record<string, string> => ({ ...fixerEnv(process.env, "none"), CI: "1" });

export const TEST_TIMEOUT_MS = 5 * 60_000;

export interface Exit {
  code: number;
  out: string;
}

/** Run a script of the checkout's own node_modules with this Node: never npx, never a download. */
async function nodeScript(dir: string, script: string, args: string[]): Promise<Exit> {
  const file = join(dir, "node_modules", script);
  if (!existsSync(file)) throw new Error(`${script} is not installed in ${dir}/node_modules (run npm ci in the game folder)`);
  try {
    const r = await run(process.execPath, [file, ...args], { cwd: dir, env: env(), timeout: TEST_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 });
    return { code: 0, out: r.stdout + r.stderr };
  } catch (e) {
    const err = e as { code?: unknown; stdout?: string; stderr?: string };
    return { code: typeof err.code === "number" ? err.code : 1, out: `${err.stdout ?? ""}${err.stderr ?? ""}` };
  }
}

export const typecheck = (dir: string): Promise<Exit> => nodeScript(dir, "typescript/bin/tsc", ["--noEmit"]);

export interface TestCase {
  /** File, relative to the checkout, then the test's full name. */
  id: string;
  status: string;
}

export interface TestRun {
  code: number;
  passed: number;
  failed: number;
  /** Files that failed to load or run at all. */
  failedFiles: number;
  cases: TestCase[];
}

interface VitestJson {
  numPassedTests?: number;
  numFailedTests?: number;
  numFailedTestSuites?: number;
  testResults?: Array<{ name?: string; assertionResults?: Array<{ fullName?: string; status?: string }> }>;
}

function parseVitest(dir: string, text: string): Omit<TestRun, "code"> {
  const v = JSON.parse(text) as VitestJson;
  const cases = (v.testResults ?? []).flatMap((f) => {
    const file = (f.name ?? "").startsWith(dir) ? (f.name ?? "").slice(dir.length + 1) : (f.name ?? "");
    return (f.assertionResults ?? []).map((a) => ({ id: `${file} > ${a.fullName ?? ""}`, status: a.status ?? "unknown" }));
  });
  return { passed: v.numPassedTests ?? 0, failed: v.numFailedTests ?? 0, failedFiles: v.numFailedTestSuites ?? 0, cases };
}

/** `vitest run` in a checkout (some files, or all), read back from its JSON report. */
export async function vitest(dir: string, report: string, files: readonly string[] = []): Promise<TestRun> {
  rmSync(report, { force: true });
  const r = await nodeScript(dir, "vitest/vitest.mjs", ["run", "--reporter=json", `--outputFile=${report}`, ...files]);
  if (!existsSync(report)) throw new Error(`vitest wrote no report in ${dir} (exit ${r.code}): ${r.out.slice(-300)}`);
  return { code: r.code, ...parseVitest(dir, readFileSync(report, "utf8")) };
}

/** Old tests missing from the new run, or no longer passing there. */
export function lostTests(old: TestRun, now: TestRun): string[] {
  const after = new Map(now.cases.map((c) => [c.id, c.status]));
  return old.cases.filter((c) => c.status === "passed" && after.get(c.id) !== "passed").map((c) => c.id);
}
