import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";

/** Where one night keeps its files, all under the run folder. */
export interface RunFiles {
  dir: string;
  log: string;
  queue: string;
  /** Omega's file run store: a checkpoint after each workflow step. */
  runs: string;
  lock: string;
  /** One folder per bug: state, shrunk recording, prompt files. */
  bugs: string;
  worktrees: string;
  recordings: string;
  /** OMEGA_HOME, so Omega's store key stays in the run folder. */
  omegaHome: string;
}

export function runFiles(dir: string): RunFiles {
  return {
    dir,
    log: join(dir, "run-log.jsonl"),
    queue: join(dir, "queue.jsonl"),
    runs: join(dir, "workflow-runs.json"),
    lock: join(dir, "night.lock"),
    bugs: join(dir, "bugs"),
    worktrees: join(dir, "worktrees"),
    recordings: join(dir, "recordings-night"),
    omegaHome: join(dir, "omega"),
  };
}

/** Write a whole file so a reader never sees half of it, and flush it to disk. */
export function writeFileDurable(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = openSync(tmp, "w");
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, file);
}
