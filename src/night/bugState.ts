import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BugPayload } from "../bugs/queue.ts";
import { type Recording, parseRecording } from "../record/recording.ts";
import type { Finding } from "../rules/types.ts";
import { projectPath } from "../safety/paths.ts";
import { checkBug } from "../safety/programs.ts";
import { type RunFiles, writeFileDurable } from "./files.ts";

export type Outcome = "committed" | "rejected" | "already-fixed" | "not-a-bug" | "needs-v" | "out-of-attempts" | "set-aside";

/** Why a step stopped the run without an answer; the driver puts the job back. */
export type Blocked = "unavailable" | "cap" | "stopped";

/** A bug's own state on disk, written by each step before it returns. */
export interface BugState {
  bug: string;
  key: string;
  payload: BugPayload;
  /** The shrunk recording and the finding it gives on the tip. */
  shrunk?: string;
  finding?: Finding;
  worktree?: string;
  /** The tip the worktree started from. */
  base?: string;
  changed?: string;
  session?: string;
  blocked?: Blocked | null;
  /** How long to wait before the next try after the provider was not there, s. */
  waitSeconds?: number;
  /** Which agent was not there, for the log: "provider unavailable" (the Fixer) or "referee unavailable". */
  why?: string;
  /** The Tirion session a run resumed, so a session is resumed only once. */
  resumed?: string;
  outcome?: Outcome;
  commit?: string;
}

export const bugDir = (files: RunFiles, bug: string): string => join(files.bugs, checkBug(bug));
const stateFile = (files: RunFiles, bug: string): string => join(bugDir(files, bug), "state.json");

export function readState(files: RunFiles, bug: string): BugState | null {
  const file = stateFile(files, bug);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as BugState) : null;
}

export function mustState(files: RunFiles, bug: string): BugState {
  const s = readState(files, bug);
  if (!s) throw new Error(`no state for ${bug}`);
  return s;
}

export function saveState(files: RunFiles, s: BugState): void {
  writeFileDurable(stateFile(files, s.bug), `${JSON.stringify(s, null, 2)}\n`);
}

export function updateState(files: RunFiles, bug: string, change: Partial<BugState>): BugState {
  const s = { ...mustState(files, bug), ...change };
  saveState(files, s);
  return s;
}

/** A recording named by the queue or the bug state: checked to be in the project, then parsed. */
export function readRecording(path: string): Recording {
  return parseRecording(readFileSync(projectPath(path, "recording"), "utf8"));
}
