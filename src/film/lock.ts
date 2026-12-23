import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { removeWorktree, worktreesUnder } from "./worktrees.ts";

/** One film at a time per run folder: night/film.lock holds the film command's pid. */
export const lockFileOf = (runDir: string): string => join(runDir, "film.lock");

const readProc = (pid: number, what: "cmdline" | "environ"): string => {
  try {
    return readFileSync(`/proc/${pid}/${what}`, "utf8");
  } catch {
    return "";
  }
};

/** Whether `pid` is a live film command (not some other program that got the pid again). */
export const isFilmProcess = (pid: number): boolean => Number.isInteger(pid) && pid > 0 && readProc(pid, "cmdline").includes("cli/film.ts");

function readLockPid(file: string): number {
  try {
    return Number(readFileSync(file, "utf8").trim());
  } catch {
    return 0;
  }
}

/**
 * Take the film lock; null when a live film holds it. A lock left by a crashed
 * film is taken over. Returns the release function.
 */
export function takeFilmLock(runDir: string): (() => void) | null {
  const file = lockFileOf(runDir);
  mkdirSync(runDir, { recursive: true });
  for (let k = 0; k < 2; k++) {
    try {
      writeFileSync(file, `${process.pid}\n`, { flag: "wx" });
      return () => {
        if (readLockPid(file) === process.pid) rmSync(file, { force: true });
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const pid = readLockPid(file);
      if (pid !== process.pid && isFilmProcess(pid)) return null;
      rmSync(file, { force: true });
    }
  }
  return null;
}

/** Processes other than this one whose command line or environment names `dir`: vite and Chromium of a crashed film. */
export function processesUsing(dir: string): number[] {
  const out: number[] = [];
  for (const name of readdirSync("/proc")) {
    const pid = Number(name);
    if (!Number.isInteger(pid) || pid === process.pid) continue;
    if (readProc(pid, "cmdline").includes(dir) || readProc(pid, "environ").includes(dir)) out.push(pid);
  }
  return out;
}

/**
 * What a crashed film left: its processes, its worktrees and its scratch folder.
 * Call only while holding the film lock. Returns how many of each were removed.
 */
export function cleanLeftovers(gameDir: string, workDir: string): { processes: number; worktrees: number } {
  const pids = processesUsing(workDir);
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* already gone */
    }
  }
  const trees = worktreesUnder(gameDir, workDir);
  for (const w of trees) removeWorktree(gameDir, w);
  rmSync(workDir, { recursive: true, force: true });
  return { processes: pids.length, worktrees: trees.length };
}
