import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseRecording } from "../record/recording.ts";
import { projectPath } from "../safety/paths.ts";
import { checkBug, checkCommit } from "../safety/programs.ts";
import { runFiles } from "../night/files.ts";
import type { ClipJob } from "./clip.ts";

export interface FilmPlace {
  /** The night's run folder (night/). */
  runDir: string;
  gameDir: string;
  quality: number;
  /** Time limit of one clip, s. */
  maxSeconds: number;
}

/** Scratch for worktrees and frames: night/film-work. */
export const workDirOf = (runDir: string): string => join(runDir, "film-work");
export const logOf = (runDir: string): string => runFiles(runDir).log;
export const filmFileOf = (runDir: string): string => join(runDir, "film.mp4");

interface FilmPlanFile {
  recording: string;
  before: string;
  after: string;
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(projectPath(file, "film file"), "utf8")) as T;
}

/** A bug's clip, from its folder: film-plan.json names the recording and both commits; state.json the finding. */
export function bugClipJob(place: FilmPlace, bug: string): ClipJob {
  const dir = join(runFiles(place.runDir).bugs, checkBug(bug));
  const plan = readJson<FilmPlanFile>(join(dir, "film-plan.json"));
  const stateFile = join(dir, "state.json");
  const state = existsSync(stateFile) ? readJson<{ finding?: ClipJob["want"] }>(stateFile) : {};
  return {
    name: bug,
    recording: parseRecording(readFileSync(projectPath(plan.recording, "recording"), "utf8")),
    want: state.finding ?? null,
    before: checkCommit(plan.before),
    after: checkCommit(plan.after),
    gameDir: place.gameDir,
    outDir: join(dir, "film"),
    workDir: join(workDirOf(place.runDir), bug),
    log: logOf(place.runDir),
    quality: place.quality,
    maxSeconds: place.maxSeconds,
  };
}

/** A clip of any recording; the same commit on both sides is allowed (no fix yet). */
export function recordingClipJob(place: FilmPlace, file: string, before: string, after: string, name?: string): ClipJob {
  const n = name ?? basename(file).replace(/\.json$/, "");
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/.test(n)) throw new Error(`not a usable clip name: ${n}`);
  return {
    name: n,
    recording: parseRecording(readFileSync(projectPath(file, "recording"), "utf8")),
    want: null,
    before: checkCommit(before),
    after: checkCommit(after),
    gameDir: place.gameDir,
    outDir: join(place.runDir, "films", n),
    workDir: join(workDirOf(place.runDir), n),
    log: logOf(place.runDir),
    quality: place.quality,
    maxSeconds: place.maxSeconds,
  };
}
