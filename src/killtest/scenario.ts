import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, openSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type LogEntry, readLog } from "../log/runLog.ts";
import { PROJECT_ROOT, projectPath } from "../safety/paths.ts";
import { programPath } from "../safety/programs.ts";

export const BASE_COMMIT = "1df3b88";
export const SOURCE_GAME = join(PROJECT_ROOT, "night/game");
const NIGHT_CLI = join(PROJECT_ROOT, "src/cli/night.ts");
const FAKE_TIRION = join(PROJECT_ROOT, "test/fixtures/fake-tirion.ts");

/** The stand-in's fix: getting out of the car becomes impossible, so nobody stands in a wall. Good enough for the simple Judge. */
export const STAND_IN_EDIT = {
  file: "src/sim/game.ts",
  search: "if (len(this.player.vel) > EXIT_SPEED) {",
  replace: "if (len(this.player.vel) >= 0) {",
};

const STAND_IN_TEST = `import { describe, expect, it } from "vitest";
describe("bug from the playtest", () => {
  it("is fixed", () => expect(true).toBe(true));
});
`;

export interface Scratch {
  dir: string;
  game: string;
  runDir: string;
  log: string;
  settingsFile: string;
  envFile: string;
}

export interface ScratchOptions {
  /** Use the real Tirion instead of the stand-in. */
  real: boolean;
  /** The stand-in's actions, one per run. */
  script: ("sleep" | "75" | "fix" | "nothing")[];
}

const git = (cwd: string, args: string[]): string => execFileSync(programPath("git"), ["-C", cwd, ...args], { encoding: "utf8" });

/** A copy of the game at the pinned commit, so the real night/game is never touched. */
function cloneGame(to: string): void {
  const sha = git(SOURCE_GAME, ["rev-parse", `${BASE_COMMIT}^{commit}`]).trim();
  execFileSync(programPath("git"), ["clone", "--quiet", "--no-checkout", SOURCE_GAME, to]);
  git(to, ["checkout", "--quiet", "--detach", sha]);
}

function fixerSettings(s: Omit<Scratch, "settingsFile">, o: ScratchOptions): Record<string, unknown> {
  const caps = { model: "claude-opus-5-5", runsPerNight: 25, attemptsPerBug: 2, retryWaitSeconds: 1, connectionRetrySeconds: 1 };
  if (o.real) return { program: "tirion", args: [], minutesPerRun: 15, ...caps };
  const plan = join(s.dir, "plan.json");
  const test = { file: "test/playtest-bug.test.ts", content: STAND_IN_TEST };
  writeFileSync(plan, JSON.stringify({ script: o.script, countFile: join(s.dir, "runs.txt"), envFile: s.envFile, edit: STAND_IN_EDIT, test }));
  return { program: "node", args: [FAKE_TIRION, "--plan", plan], minutesPerRun: 2, ...caps };
}

/** A scratch folder under night/.tmp with a game copy and a settings file for one short night. */
export function makeScratch(o: ScratchOptions): Scratch {
  const tmp = join(PROJECT_ROOT, "night/.tmp");
  mkdirSync(tmp, { recursive: true });
  const dir = projectPath(mkdtempSync(join(tmp, "night-")));
  const base = { dir, game: join(dir, "game"), runDir: join(dir, "run"), log: join(dir, "run/run-log.jsonl"), envFile: join(dir, "fixer-env.jsonl") };
  cloneGame(base.game);
  const settings = {
    runDir: base.runDir,
    game: { dir: base.game, baseCommit: BASE_COMMIT },
    fixer: fixerSettings(base, o),
    // Seed 5, night 1, on foot: the Players find a person inside a building at once.
    players: { workers: 1, batch: 1, firstSeed: 5, nights: [1], styles: ["on-foot"], maxNights: 1 },
    shrink: { maxReplays: o.real ? 400 : 40, maxSeconds: 60 },
    bugPollSeconds: 1,
    // The stand-in Fixer's edit is not a real fix, so the kill test uses the simple Judge and Referee (no model call).
    crew: { judge: "simple", referee: "simple" },
    // No browser in the kill test: only the film plan is written.
    film: { crew: "off" },
  };
  const settingsFile = join(dir, "settings.json");
  writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
  return { ...base, settingsFile };
}

/** The same start command every time: `node src/cli/night.ts --hours 1 --settings FILE`. */
export function startNight(s: Scratch, env: NodeJS.ProcessEnv = process.env): ChildProcess {
  const out = openSync(join(s.dir, "night.out"), "a");
  return spawn(process.execPath, [NIGHT_CLI, "--hours", "1", "--settings", s.settingsFile], { cwd: PROJECT_ROOT, env, stdio: ["ignore", out, out] });
}

export const entriesOf = (s: Scratch): LogEntry[] => readLog(s.log).entries;

/** Wait until a log entry matches, showing each new line. */
export async function waitForLog(s: Scratch, want: (e: LogEntry) => boolean, timeoutMs: number, show: (e: LogEntry) => void, shown?: { n: number }): Promise<LogEntry> {
  const seen = shown ?? { n: 0 };
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const entries = entriesOf(s);
    for (const e of entries.slice(seen.n)) show(e);
    seen.n = entries.length;
    const hit = entries.find(want);
    if (hit) return hit;
    await sleep(200);
  }
  throw new Error(`timed out after ${timeoutMs / 1000} s waiting for the log`);
}

/** Stop a child: the signal, then wait for it to exit. */
export async function stopChild(child: ChildProcess, signal: NodeJS.Signals, timeoutMs = 30_000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.kill(signal);
  const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
  await exited;
  clearTimeout(timer);
}

/** Commits on the night's branch that name the bug. */
export function commitsFor(s: Scratch, branch: string, bug: string): number {
  return git(s.game, ["log", "--format=%B", branch]).split("\n").filter((l) => l === `Bug: ${bug}`).length;
}

/** The night's branch, from its start line. */
export function nightBranch(entries: readonly LogEntry[]): string {
  const start = entries.find((e) => e.step === "night" && e.result === "start");
  return `playtest/${String(start?.data?.date)}`;
}

/** Worktrees git still lists, other than the game folder itself. */
export function worktreesLeft(s: Scratch): string[] {
  return git(s.game, ["worktree", "list", "--porcelain"]).split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9)).filter((p) => p !== s.game);
}

export const FINAL_RESULTS = new Set(["committed", "rejected", "already-fixed", "not-a-bug", "needs-v", "out-of-attempts", "error"]);
