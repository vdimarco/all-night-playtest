import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { workDirOf } from "../../film/bugJob.ts";
import { cleanLeftovers, takeFilmLock } from "../../film/lock.ts";
import { appendLog } from "../../log/runLog.ts";
import { firstExecutable } from "../../safety/programs.ts";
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
    FILM_CLI, "bug", bug, "--run-dir", o.runDir, "--game", o.gameDir,
    "--quality", String(o.quality ?? 2), "--minutes", String(o.minutesPerBug ?? DEFAULT_MINUTES),
  ];
  return { program: firstExecutable(["/usr/bin", "/bin"], "taskset"), args: ["-c", cpuList(cpus), process.execPath, ...film] };
}

/** The film command in its own process group, its output in the bug's folder; it does not keep the night alive. */
function launchFilm(o: BrowserFilmOptions, bug: string): ChildProcess {
  const cmd = filmCommand(o, bug);
  const out = openSync(join(runFiles(o.runDir).bugs, bug, "film-output.txt"), "w");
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
  return {
    film: async (input) => {
      const plan = await simpleFilmCrew.film(input);
      waiting.push(input.bug);
      chain = chain.then(() => filmOne(o, input.bug)).finally(() => void waiting.splice(waiting.indexOf(input.bug), 1));
      return plan;
    },
    pending: () => [...waiting],
    idle: () => chain,
  };
}
