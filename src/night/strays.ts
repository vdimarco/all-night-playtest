import { readFileSync, readdirSync } from "node:fs";

function cmdline(pid: number): string[] {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
  } catch {
    return [];
  }
}

/**
 * Processes (other than this one) whose command line names `path` as a whole
 * argument: a Fixer left running by a process that was killed. Linux only;
 * elsewhere none are found.
 */
export function straysFor(path: string): number[] {
  let pids: number[];
  try {
    pids = readdirSync("/proc").filter((d) => /^\d+$/.test(d)).map(Number);
  } catch {
    return [];
  }
  return pids.filter((pid) => pid !== process.pid && cmdline(pid).includes(path));
}

/** Kill every stray that still works in `path`. Returns their pids. */
export function killStrays(path: string): number[] {
  const pids = straysFor(path);
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
  return pids;
}
