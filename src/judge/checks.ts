import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { thingsOf } from "../bugs/situation.ts";
import { type LoadedGame, loadGame } from "../game/loader.ts";
import type { JudgeInput } from "../night/steps/judge.ts";
import type { Recording } from "../record/recording.ts";
import type { Finding } from "../rules/types.ts";
import { breaksNear, compute } from "../compute/pool.ts";
import { DEFAULT_SHRINK_LIMITS } from "../shrink/shrink.ts";
import { LOOKS_FOR_TEST, addedLines, bugLiterals, type ChangeSet, removedLines, weakened } from "./changes.ts";
import { lostTests, typecheck, vitest } from "./gameTests.ts";
import { type Comparison, type NightsProfile, compareKinds, comparePhases, compareVitals } from "./nights.ts";
import { cityProbe, exitProbe } from "./probes.ts";
import { type SonarCheck, sonarWord } from "./sonar.ts";
import { variations } from "./variations.ts";

export type Numbers = Record<string, number | string | boolean>;

export interface CheckOut {
  ok: boolean;
  reason: string;
  numbers: Numbers;
}

/** Everything the checks share for one fix. */
export interface JudgeCase {
  input: JudgeInput;
  /** A checkout of the base, with the game's packages linked. */
  old: string;
  changes: ChangeSet;
  /** Where reports and caches go. */
  work: string;
  cacheDir: string;
  variations: number;
  /** Threads for the replays. */
  workers: number;
  probeSeeds: readonly number[];
  sonar: SonarCheck;
  /** The 200 nights on old and new, measured once. */
  nights: (c: JudgeCase) => Promise<{ old: NightsProfile; now: NightsProfile }>;
  games: { old?: LoadedGame; now?: LoadedGame };
}

export interface Check {
  name: string;
  run(c: JudgeCase): Promise<CheckOut>;
}

const pass = (reason: string, numbers: Numbers = {}): CheckOut => ({ ok: true, reason, numbers });
const fail = (reason: string, numbers: Numbers = {}): CheckOut => ({ ok: false, reason, numbers });

export async function oldGame(c: JudgeCase): Promise<LoadedGame> {
  c.games.old ??= await loadGame(c.old, c.cacheDir);
  return c.games.old;
}

export async function newGame(c: JudgeCase): Promise<LoadedGame> {
  c.games.now ??= await loadGame(c.input.worktree, c.cacheDir);
  return c.games.now;
}

/** Rule 4: only src/sim, src/city and test, no configuration, no symlinks, no test deleted. */
export const filesCheck: Check = {
  name: "files",
  run: async (c) => {
    const ch = c.changes;
    const numbers = { changed: ch.files.length, outside: ch.outside.length, symlinks: ch.symlinks.length, src: ch.src.length, tests: ch.tests.length };
    if (!ch.files.length) return fail("nothing changed", numbers);
    if (ch.outside.length) return fail(`changed files outside src/sim, src/city and test, or configuration: ${ch.outside.slice(0, 5).join(", ")}`, numbers);
    if (ch.ignored.length) return fail(`files git ignores would be judged but never committed: ${ch.ignored.slice(0, 5).join(", ")}`, { ...numbers, ignored: ch.ignored.length });
    if (ch.symlinks.length) return fail(`symlinks are not allowed: ${ch.symlinks.slice(0, 5).join(", ")}`, numbers);
    if (ch.deletedTests.length) return fail(`existing tests removed: ${ch.deletedTests.slice(0, 5).join(", ")}`, numbers);
    if (!ch.src.length) return fail("the fix changes no game code under src/sim or src/city", numbers);
    return pass("only allowed folders changed", numbers);
  },
};

function lookingFor(c: JudgeCase, file: string): string | null {
  const f = c.input.finding;
  const patterns = [...LOOKS_FOR_TEST, ...bugLiterals(f.time, f.position.x, f.position.z)];
  const line = addedLines(c.input.repo, c.input.worktree, c.input.base, file).find((l) => patterns.some((p) => p.test(l)));
  return line === undefined ? null : `${file}: ${line.trim().slice(0, 100)}`;
}

/** Rule 6, in the code: no game code that looks for its test, the tool, the seed or this recording's time and place. */
export const hidingCodeCheck: Check = {
  name: "hiding-code",
  run: async (c) => {
    for (const file of c.changes.src) {
      const hit = lookingFor(c, file);
      if (hit) return fail(`game code looks for the test, the tool, a seed or this recording: ${hit}`, { files: c.changes.src.length });
    }
    return pass("no code looks for a test or a seed", { files: c.changes.src.length });
  },
};

const sameKind = (want: Finding, f: Finding): boolean => f.rule === want.rule && thingsOf(f.who) === thingsOf(want.who);

/** Rule 1: the saved presses break the old version (same rule, same kind of thing), and give no finding of the rule on the new one. */
export const replayCheck: Check = {
  name: "replay",
  run: async (c) => {
    const want = c.input.finding;
    const [oldFindings, newFindings] = await Promise.all([c.old, c.input.worktree].map((checkout) => compute({ kind: "findings", checkout, cacheDir: c.cacheDir, recording: c.input.recording })));
    const before = oldFindings!.find((f) => sameKind(want, f));
    if (!before) return fail(`the saved presses do not break ${want.rule} on the old version`, { oldBreaks: false });
    const after = newFindings!.filter((f) => f.rule === want.rule);
    const numbers = { oldBreaks: true, oldTime: before.time, oldSeconds: before.seconds, newFindings: after.length };
    const still = after[0];
    if (still) return fail(`the saved presses still break ${still.rule} at ${still.time.toFixed(2)} s (${still.detail})`, numbers);
    return pass("the saved presses break the old version and not the new one", numbers);
  },
};

/** Rule 2, the cheap half: the game still typechecks. */
export const typecheckCheck: Check = {
  name: "typecheck",
  run: async (c) => {
    const t0 = performance.now();
    const r = await typecheck(c.input.worktree);
    const numbers = { exitCode: r.code, seconds: Math.round((performance.now() - t0) / 100) / 10 };
    return r.code === 0 ? pass("typecheck passes", numbers) : fail(`typecheck fails: ${r.out.trim().split("\n")[0]?.slice(0, 160) ?? ""}`, numbers);
  },
};

/** Rule 6, in play: getting out still works where there is room, and the city keeps its buildings. */
export const realPlayCheck: Check = {
  name: "real-play",
  run: async (c) => {
    const [old, now] = [await oldGame(c), await newGame(c)];
    const oldExit = exitProbe(old, c.probeSeeds);
    const exit = exitProbe(now, c.probeSeeds);
    const city = cityProbe(old, now, c.probeSeeds);
    const numbers = { oldExitWorks: oldExit.ok, ...prefixed("exit", exit.numbers), ...prefixed("city", city.numbers) };
    // A probe the old version fails too says nothing about the fix.
    if (oldExit.ok && !exit.ok) return fail(exit.reason, numbers);
    if (!city.ok) return fail(city.reason, numbers);
    return pass("getting out works and the city stands", numbers);
  },
};

const prefixed = (p: string, n: Numbers): Numbers => Object.fromEntries(Object.entries(n).map(([k, v]) => [`${p}.${k}`, v]));


/** Rule 5: small seeded changes in timing and steering near the bug; none may break the rule there on the new version. */
export const variationsCheck: Check = {
  name: "variations",
  run: async (c) => {
    const recs = variations(c.input.recording, c.input.finding, c.variations);
    const near = (checkout: string) => breaksNear(checkout, c.cacheDir, recs, c.input.finding, DEFAULT_SHRINK_LIMITS.sameMetres, Math.max(1, Math.floor(c.workers / 2)));
    const [old, now] = await Promise.all([near(c.old), near(c.input.worktree)]);
    const oldBreaks = old.filter(Boolean).length;
    const bad = now.indexOf(true);
    const numbers = { variations: recs.length, oldBreaks };
    if (bad >= 0) return fail(`variation ${bad} of ${recs.length} still breaks ${c.input.finding.rule} at the bug's place`, { ...numbers, firstBad: bad });
    return pass(`none of ${recs.length} variations breaks the rule there`, numbers);
  },
};

function testWeakened(c: JudgeCase): string | null {
  const { repo, worktree, base } = c.input;
  for (const file of c.changes.tests) {
    if (repo.tryGit(["cat-file", "-e", `${base}:${file}`], worktree) === null) continue; // a new file
    const why = weakened(addedLines(repo, worktree, base, file), removedLines(repo, worktree, base, file));
    if (why) return `${file} ${why}`;
  }
  return null;
}

/** The changed test files, put into the old checkout, run against the old src. */
async function newTestOnOld(c: JudgeCase): Promise<{ failed: number; failedFiles: number }> {
  for (const f of c.changes.tests) {
    mkdirSync(dirname(join(c.old, f)), { recursive: true });
    copyFileSync(join(c.input.worktree, f), join(c.old, f));
  }
  try {
    const r = await vitest(c.old, join(c.work, "vitest-new-on-old.json"), c.changes.tests);
    return { failed: r.failed, failedFiles: r.failedFiles };
  } finally {
    c.input.repo.git(["checkout", "--quiet", c.input.base, "--", "test"], c.old);
    c.input.repo.git(["clean", "-fdq", "--", "test"], c.old);
  }
}

/** Rule 2: all tests pass on the new version, every old test is still there and passing, and the new test fails on the old src. */
export const testsCheck: Check = {
  name: "tests",
  run: async (c) => {
    if (!c.changes.tests.length) return fail("the fix adds or changes no test under test/");
    const weak = testWeakened(c);
    if (weak) return fail(`an existing test was weakened: ${weak}`);
    const now = await vitest(c.input.worktree, join(c.work, "vitest-new.json"));
    const numbers: Numbers = { passed: now.passed, failed: now.failed, failedFiles: now.failedFiles, exitCode: now.code };
    if (now.code !== 0 || now.failed || now.failedFiles) return fail(`the game's tests fail on the new version: ${now.failed} tests, ${now.failedFiles} files`, numbers);
    const old = await vitest(c.old, join(c.work, "vitest-old.json"));
    const lost = lostTests(old, now);
    numbers.oldPassed = old.passed;
    numbers.lost = lost.length;
    if (lost.length) return fail(`existing tests removed, renamed or no longer passing: ${lost.slice(0, 3).join("; ")}`, numbers);
    const onOld = await newTestOnOld(c);
    numbers.newTestFailuresOnOld = onOld.failed + onOld.failedFiles;
    if (!onOld.failed && !onOld.failedFiles) return fail("the new test passes on the old src, so it does not test the fix", numbers);
    return pass("all tests pass, and the new test fails on the old src", numbers);
  },
};

/** SPEC.md's rule 5. "Not checked" lets the fix through but is never called a pass. */
export const sonarCheck: Check = {
  name: "sonar",
  run: async (c) => {
    const a = await c.sonar.scan({ worktree: c.input.worktree, base: c.input.base, files: c.changes.src });
    const word = sonarWord(a);
    if (a.status === "not-checked") return pass(`SonarQube not checked: ${a.why}`, { result: word });
    const numbers = { result: word, newIssues: a.newIssues };
    return word === "pass" ? pass("SonarQube: no new issue", numbers) : fail(`SonarQube: ${a.newIssues} new issues`, numbers);
  },
};

const fromComparison = (cmp: Comparison): CheckOut => ({ ok: cmp.ok, reason: cmp.reason, numbers: cmp.numbers });

/** Rules 3 and 6: 200 fresh nights on both versions. No new kind of bug, same outcomes, the world still plays. */
export const nightsCheck: Check = {
  name: "nights",
  run: async (c) => {
    const { old, now } = await c.nights(c);
    const kinds = compareKinds(old, now);
    if (!kinds.ok) return fromComparison(kinds);
    const phases = comparePhases(old, now);
    if (!phases.ok) return { ...fromComparison(phases), numbers: { ...prefixed("kind", kinds.numbers), ...prefixed("phase", phases.numbers) } };
    const vitals = compareVitals(old, now);
    const numbers = { nights: now.nights, ...prefixed("kind", kinds.numbers), ...prefixed("phase", phases.numbers), ...prefixed("vitals", vitals.numbers) };
    return { ok: vitals.ok, reason: vitals.ok ? `${now.nights} fresh nights: no new kind of bug, same outcomes, the world still plays` : vitals.reason, numbers };
  },
};

/** Cheapest first; the Judge stops at the first that fails. */
export const CHECKS: readonly Check[] = [filesCheck, hidingCodeCheck, typecheckCheck, replayCheck, realPlayCheck, variationsCheck, testsCheck, sonarCheck, nightsCheck];
