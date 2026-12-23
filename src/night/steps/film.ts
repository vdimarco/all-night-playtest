import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { filmToolsMissing } from "../../film/browser.ts";
import { filmFileOf, workDirOf } from "../../film/bugJob.ts";
import { logFilm, madeClips } from "../../film/filmLog.ts";
import { joinFilm } from "../../film/join.ts";
import { cleanLeftovers, takeFilmLock } from "../../film/lock.ts";
import { filmsToRedo } from "../../film/pending.ts";
import type { FilmSettings } from "../../film/settings.ts";
import { type LogEntry, appendLog } from "../../log/runLog.ts";
import { projectPath } from "../../safety/paths.ts";
import { checkBug, programPath } from "../../safety/programs.ts";
import { runFiles, writeFileDurable } from "../files.ts";

export interface FilmInput {
  bug: string;
  bugDir: string;
  recording: string;
  before: string;
  after: string;
}

export interface FilmResult {
  /** What was made: a film, or for now the plan for one. */
  file: string;
  filmed: boolean;
}

/** Films the old and new versions: the simple crew writes the plan, the browser crew also films it. */
export interface FilmCrew {
  film(input: FilmInput): Promise<FilmResult>;
}

/** Writes down what to film: the recording and the two commits. */
export const simpleFilmCrew: FilmCrew = {
  film: async (input) => {
    const file = join(input.bugDir, "film-plan.json");
    writeFileDurable(file, `${JSON.stringify({ bug: input.bug, recording: input.recording, before: input.before, after: input.after }, null, 2)}\n`);
    return { file, filmed: false };
  },
};

export interface BrowserFilmOptions {
  /** The night's run folder (night/), which holds bugs/ and the run log. */
  runDir: string;
  /** The game repo with both commits and node_modules (playwright, vite). */
  gameDir: string;
  /** The page's fixed picture quality, ?q=. */
  quality?: number;
  /** Time limit of one bug's film, minutes (settings film.minutesPerBug, default 10). */
  minutesPerBug?: number;
  /** Fires when the night stops: a running film is stopped and cleaned up. */
  stop?: AbortSignal;
  /** Starts the film of one bug as the leader of its own process group; tests replace it. */
  launch?: (bug: string) => ChildProcess;
}

/** A film crew that films beside the bug loop: film() returns at once, one film runs at a time. */
export interface BackgroundFilmCrew extends FilmCrew {
  /** Bugs waiting for, or in, their film. */
  pending(): string[];
  /** Resolves when every film asked for so far is done. */
  idle(): Promise<void>;
  /** Film a bug whose plan was written before, as after a restart. */
  again(bug: string): void;
}

const DEFAULT_MINUTES = 10;
/** The film command's own limit is per clip; making worktrees and joining the film get this much more, s. */
const GRACE_SECONDS = 120;

const FILM_CLI = join(import.meta.dirname, "../../cli/film.ts");

/** The last two CPUs: the browser, vite and ffmpeg use at most 2 CPU threads while the night runs. */
export function cpuList(cpus = availableParallelism()): string {
  return cpus <= 2 ? "0" : `${cpus - 2},${cpus - 1}`;
}

/** The film command for one bug: `taskset -c CPUS node src/cli/film.ts bug B001 ...`; children keep the CPU set. */
export function filmCommand(o: BrowserFilmOptions, bug: string, cpus?: number): { program: string; args: string[] } {
  const film = [
    FILM_CLI, "bug", checkBug(bug), "--run-dir", projectPath(o.runDir, "run folder"), "--game", projectPath(o.gameDir, "game folder"),
    "--quality", String(o.quality ?? 2), "--minutes", String(o.minutesPerBug ?? DEFAULT_MINUTES),
  ];
  return { program: programPath("taskset"), args: ["-c", cpuList(cpus), process.execPath, ...film] };
}

/** The film command in its own process group, its output in the bug's folder; it does not keep the night alive. */
function launchFilm(o: BrowserFilmOptions, bug: string): ChildProcess {
  const cmd = filmCommand(o, bug);
  const out = openSync(join(runFiles(o.runDir).bugs, checkBug(bug), "film-output.txt"), "w");
  try {
    return spawn(cmd.program, cmd.args, { detached: true, stdio: ["ignore", out, out] });
  } finally {
    closeSync(out);
  }
}

/** Kill the film and everything it started: they share its process group. */
function killGroup(child: ChildProcess): void {
  try {
    if (child.pid) process.kill(-child.pid, "SIGKILL");
  } catch {
    /* already gone */
  }
}

/** Exit 0: clip made; 2: clip not made; 3: another film held the lock. Each is logged by the film itself. */
const LOGGED_EXITS = new Set([0, 2, 3]);

/** Waits for the film; "" when it ended by itself, else what went wrong. */
function waitFilm(child: ChildProcess, maxSeconds: number, stop?: AbortSignal): Promise<string> {
  return new Promise((resolve) => {
    let why = "";
    const end = (reason: string) => {
      why = reason;
      killGroup(child);
    };
    const timer = setTimeout(() => end(`the film took longer than ${maxSeconds} s and was stopped`), maxSeconds * 1000);
    const onStop = () => end("the night stopped");
    stop?.addEventListener("abort", onStop, { once: true });
    child.once("error", (e) => resolve(e.message));
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      stop?.removeEventListener("abort", onStop);
      killGroup(child); // anything it left running
      resolve(why || (code !== null && LOGGED_EXITS.has(code) ? "" : `the film exited with ${code ?? signal}`));
    });
    child.unref();
  });
}

/** After a film that was killed or crashed: its worktrees and scratch go, under the film lock. */
function cleanAfter(o: BrowserFilmOptions): void {
  const release = takeFilmLock(o.runDir);
  if (!release) return;
  try {
    cleanLeftovers(o.gameDir, workDirOf(o.runDir));
  } finally {
    release();
  }
}

/** Film one bug; never throws. */
async function filmOne(o: BrowserFilmOptions, bug: string): Promise<void> {
  const log = runFiles(o.runDir).log;
  try {
    if (o.stop?.aborted) return;
    const child = (o.launch ?? ((b: string) => launchFilm(o, b)))(bug);
    appendLog(log, { step: "film", result: "started", bug, data: { name: bug, pid: child.pid } });
    const error = await waitFilm(child, (o.minutesPerBug ?? DEFAULT_MINUTES) * 60 + GRACE_SECONDS, o.stop);
    if (!error) return;
    appendLog(log, { step: "film", result: "failed", bug, data: { name: bug, reason: error } });
    cleanAfter(o);
  } catch (e) {
    appendLog(log, { step: "film", result: "failed", bug, data: { name: bug, reason: e instanceof Error ? e.message : String(e) } });
  }
}

/**
 * Writes the plan and returns at once; the film is made beside the bug loop, in a
 * child process group held to two CPUs, one film at a time. A film that fails never
 * fails the bug's fix: it is logged and the night goes on. `npm run film` films any
 * bug whose film did not get made.
 */
export function browserFilmCrew(o: BrowserFilmOptions): BackgroundFilmCrew {
  let chain: Promise<void> = Promise.resolve();
  const waiting: string[] = [];
  const again = (bug: string): void => {
    if (waiting.includes(bug)) return; // asked for again after a restart and by its own step: filmed once
    waiting.push(bug);
    chain = chain.then(() => filmOne(o, bug)).finally(() => void waiting.splice(waiting.indexOf(bug), 1));
  };
  return {
    film: async (input) => {
      const plan = await simpleFilmCrew.film(input);
      again(input.bug);
      return plan;
    },
    pending: () => [...waiting],
    idle: () => chain,
    again,
  };
}

/** A night's films: the crew the bug loop uses, and the background crew when it films. */
export interface NightFilms {
  crew: FilmCrew;
  background: BackgroundFilmCrew | null;
}

export interface NightFilmOptions {
  runDir: string;
  gameDir: string;
  log: string;
  film: FilmSettings;
  stop: AbortSignal;
  /** Whether this machine can film: null when it can, else why not. Tests replace it. */
  toolsMissing?: (nodeModules: string) => string | null;
  launch?: BrowserFilmOptions["launch"];
}

/**
 * The film crew of a real night. With film.crew "browser" (the default) the film is
 * made beside the bug loop; with "off", or when Chromium, ffmpeg or the game's
 * Playwright is missing (logged as "skipped"), only the plan is written.
 */
export function nightFilms(o: NightFilmOptions): NightFilms {
  if (o.film.crew === "off") return { crew: simpleFilmCrew, background: null };
  const missing = (o.toolsMissing ?? filmToolsMissing)(join(o.gameDir, "node_modules"));
  if (missing) {
    logFilm(o.log, "film", "skipped", { reason: missing });
    return { crew: simpleFilmCrew, background: null };
  }
  const { runDir, gameDir, stop, launch } = o;
  const background = browserFilmCrew({ runDir, gameDir, stop, quality: o.film.quality, minutesPerBug: o.film.minutesPerBug, ...(launch ? { launch } : {}) });
  return { crew: background, background };
}

/** After a restart: films that were asked for and not made are made, beside the bug loop. */
export function redoFilms(films: NightFilms, runDir: string, entries: readonly LogEntry[]): string[] {
  if (!films.background) return [];
  const bugs = filmsToRedo(runDir, entries);
  for (const bug of bugs) films.background.again(bug);
  return bugs;
}

/** Join night/film.mp4 from the clips the log lists (up to 10), under the film lock; never throws. */
async function joinNightFilm(runDir: string, log: string): Promise<void> {
  if (!madeClips(log).length) return;
  const release = takeFilmLock(runDir);
  if (!release) {
    logFilm(log, "film", "skipped", { reason: "another film is running; join with npm run film" });
    return;
  }
  try {
    await joinFilm(log, filmFileOf(runDir));
  } catch (e) {
    logFilm(log, "film", "failed", { reason: e instanceof Error ? e.message : String(e) });
  } finally {
    release();
  }
}

/**
 * The end of the night's films: wait for the films asked for, each up to its own
 * limit (a stop has already ended them), then join the night's film unless the
 * night was stopped by a signal and will go on.
 */
export async function finishFilms(films: NightFilms, runDir: string, log: string, andJoin: boolean): Promise<void> {
  if (!films.background) return;
  await films.background.idle();
  if (andJoin) await joinNightFilm(runDir, log);
}
