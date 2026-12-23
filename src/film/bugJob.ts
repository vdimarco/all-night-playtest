import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { readLog, type LogEntry } from "../log/runLog.ts";
import { LOG } from "../night/tally.ts";
import { parseRecording } from "../record/recording.ts";
import { rebuilt } from "../safety/fresh.ts";
import { projectPath } from "../safety/paths.ts";
import { checkBug, checkCommit } from "../safety/programs.ts";
import { runFiles } from "../night/files.ts";
import type { ClipJob } from "./clip.ts";
import { type ExampleLine, clearerExamples } from "./source.ts";

/** A clip name that is not a bug: letters, digits and hyphens. */
const CLIP_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/;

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

interface StateFile {
  key?: unknown;
  finding?: ClipJob["want"];
}

/** What the Fixer said it changed in its last finished run of the bug, from the log. */
export function fixerChange(entries: readonly LogEntry[], bug: string): string | undefined {
  const done = entries.findLast((e) => e.step === LOG.fix && e.result === "done" && e.bug === bug);
  const changed = done?.data?.changed;
  return typeof changed === "string" && changed.trim() !== "" ? changed : undefined;
}

/** Log examples that may show the bug more clearly than its own shrunk recording. */
function examplesOf(entries: readonly LogEntry[], state: StateFile): ExampleLine[] {
  if (typeof state.key !== "string" || !state.finding) return [];
  return clearerExamples(entries, state.key, state.finding.seconds);
}

/** A bug's clip, from its folder: film-plan.json names the recording and both commits; state.json the finding. */
export function bugClipJob(place: FilmPlace, bug: string): ClipJob {
  const dir = join(runFiles(place.runDir).bugs, checkBug(bug));
  const plan = readJson<FilmPlanFile>(join(dir, "film-plan.json"));
  const stateFile = join(dir, "state.json");
  const state = existsSync(stateFile) ? readJson<StateFile>(stateFile) : {};
  const entries = readLog(logOf(place.runDir)).entries;
  const recordingFile = projectPath(plan.recording, "recording");
  const fixer = fixerChange(entries, bug);
  return {
    name: bug,
    recording: parseRecording(readFileSync(recordingFile, "utf8")),
    recordingFile,
    examples: examplesOf(entries, state),
    ...(fixer ? { fixer } : {}),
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
  const n = rebuilt(name ?? basename(file, ".json"), CLIP_NAME_RE);
  if (n === null) throw new Error("not a usable clip name: letters, digits and hyphens, up to 40");
  const recordingFile = projectPath(file, "recording");
  return {
    name: n,
    recording: parseRecording(readFileSync(recordingFile, "utf8")),
    recordingFile,
    examples: [],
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
