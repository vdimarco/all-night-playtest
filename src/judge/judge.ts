import { existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_CACHE, contentHash } from "../game/loader.ts";
import { writeFileDurable } from "../night/files.ts";
import type { Judge, JudgeInput, JudgeVerdict } from "../night/steps/judge.ts";
import { scan } from "../scan/scan.ts";
import { changeSet } from "./changes.ts";
import { CHECKS, type Check, type CheckOut, type JudgeCase } from "./checks.ts";
import { type NightsProfile, judgeTasks, profileOf } from "./nights.ts";
import { type SonarCheck, sonarNotAvailable } from "./sonar.ts";

export interface JudgeOptions {
  /** Fresh nights on each version. */
  nights: number;
  /** First seed of the fresh nights: far from the Players' seeds. */
  firstSeed: number;
  nightNumbers: readonly number[];
  styles: readonly string[];
  variations: number;
  workers: number;
  probeSeeds: readonly number[];
  sonar: SonarCheck;
  cacheDir: string;
  checks: readonly Check[];
}

export const DEFAULT_JUDGE_OPTIONS: JudgeOptions = {
  nights: 200,
  firstSeed: 900_001,
  nightNumbers: [1, 4, 8],
  styles: ["careful", "clumsy", "on-foot", "random"],
  variations: 50,
  workers: 4,
  probeSeeds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  sonar: sonarNotAvailable,
  cacheDir: DEFAULT_CACHE,
  checks: CHECKS,
};

const ms = (t0: number): number => Math.round(performance.now() - t0);

async function playNights(o: JudgeOptions, checkout: string): Promise<NightsProfile> {
  const tasks = judgeTasks(o.nights, o.firstSeed, o.nightNumbers, o.styles);
  const r = await scan({ checkout, seeds: [], nights: [], styles: [], tasks, workers: o.workers, cacheDir: o.cacheDir, vitals: true });
  return profileOf(r.results);
}

/** The old version's nights depend only on its sources and the options, so they are kept for the next fix on the same tip. */
async function oldNights(o: JudgeOptions, checkout: string): Promise<NightsProfile> {
  const key = `${await contentHash(checkout)}-${o.nights}-${o.firstSeed}-${o.nightNumbers.join(".")}-${o.styles.join(".")}`;
  const file = join(o.cacheDir, "..", "judge-old-nights", `${key}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as NightsProfile;
  const p = await playNights(o, checkout);
  writeFileDurable(file, `${JSON.stringify(p)}\n`);
  return p;
}

/** A checkout of the base for the old version, with the game's packages linked like the Fixer's worktree. */
function oldCheckout(input: JudgeInput): string {
  const path = join(input.scratch, `${input.bug}-judge-old`);
  input.repo.addDetached(path, input.base);
  const modules = join(input.repo.dir, "node_modules");
  if (existsSync(modules)) symlinkSync(modules, join(path, "node_modules"));
  return path;
}

function caseOf(o: JudgeOptions, input: JudgeInput, old: string): JudgeCase {
  const work = join(input.scratch, `${input.bug}-judge-work`);
  mkdirSync(work, { recursive: true });
  return {
    input, old, work, cacheDir: o.cacheDir, variations: o.variations, workers: o.workers, probeSeeds: o.probeSeeds, sonar: o.sonar, games: {},
    changes: changeSet(input.repo, input.worktree, input.base),
    nights: async (c) => ({ old: await oldNights(o, c.old), now: await playNights(o, c.input.worktree) }),
  };
}

function record(checks: JudgeVerdict["checks"], name: string, out: CheckOut, t0: number): void {
  checks[`${name}.ok`] = out.ok;
  checks[`${name}.ms`] = ms(t0);
  for (const [k, v] of Object.entries(out.numbers)) checks[`${name}.${k}`] = v;
}

/** Run the checks in order, stopping at the first that fails. */
async function runChecks(c: JudgeCase, list: readonly Check[]): Promise<JudgeVerdict> {
  const checks: JudgeVerdict["checks"] = {};
  const t0 = performance.now();
  let sonar = "not checked";
  for (const check of list) {
    const t = performance.now();
    const out = await check.run(c);
    record(checks, check.name, out, t);
    if (check.name === "sonar") sonar = String(out.numbers.result ?? sonar);
    if (!out.ok) return { accepted: false, reason: `${check.name}: ${out.reason}`.slice(0, 300), checks: { ...checks, totalMs: ms(t0) } };
  }
  checks.sonar = sonar;
  checks.totalMs = ms(t0);
  const sonarNote = sonar === "not checked" ? "; SonarQube was NOT checked" : "";
  return { accepted: true, reason: `all ${list.length} checks passed${sonarNote}`, checks };
}

/** The full Judge of prompt 5: plain code, cheapest check first, stops at the first failure. */
export function fullJudge(options: Partial<JudgeOptions> = {}): Judge {
  const o = { ...DEFAULT_JUDGE_OPTIONS, ...options };
  return {
    judge: async (input) => {
      const old = oldCheckout(input);
      try {
        return await runChecks(caseOf(o, input, old), o.checks);
      } finally {
        input.repo.removeWorktree(old);
      }
    },
  };
}
