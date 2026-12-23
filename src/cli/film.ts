import { existsSync, readdirSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { type FilmPlace, bugClipJob, filmFileOf, logOf, recordingClipJob, workDirOf } from "../film/bugJob.ts";
import { filmToolsMissing } from "../film/browser.ts";
import { type ClipJob, type ClipOutcome, makeClip } from "../film/clip.ts";
import { logFilm, madeClips } from "../film/filmLog.ts";
import { joinFilm } from "../film/join.ts";
import { cleanLeftovers, takeFilmLock } from "../film/lock.ts";
import { loadFilmSettings } from "../film/settings.ts";
import { runFiles } from "../night/files.ts";
import { projectPath } from "../safety/paths.ts";
import { parseInteger, runMain } from "./args.ts";

const USAGE = `usage: npm run film -- [--again]                   film every bug with a film-plan.json that has no clip yet (--again: all), then join night/film.mp4
       npm run film -- bug B001                     film one bug, then join
       npm run film -- recording FILE --before C --after C [--name N]   film any recording (C may be the same commit twice)
  options: --run-dir DIR (night)  --game DIR (night/game)  --settings FILE (night.settings.json: its "film" part)
           --quality 0..2 (settings, 2)  --minutes N (time limit per bug; settings, 10)  --no-join`;

const OPTIONS = {
  "run-dir": { type: "string" }, game: { type: "string" }, quality: { type: "string" }, before: { type: "string" }, after: { type: "string" },
  name: { type: "string" }, settings: { type: "string" }, minutes: { type: "string" }, again: { type: "boolean" }, "no-join": { type: "boolean" }, help: { type: "boolean" },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>["values"];

function minutesOf(text: string | undefined, fallback: number): number {
  if (text === undefined) return fallback;
  const n = Number(text);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`--minutes must be a positive number, got ${text}`);
  return n;
}

function placeOf(v: Values): FilmPlace {
  const s = loadFilmSettings(v.settings ?? "night.settings.json");
  return {
    runDir: projectPath(v["run-dir"] ?? "night", "--run-dir"),
    gameDir: projectPath(v.game ?? "night/game", "--game"),
    quality: parseInteger("quality", v.quality, s.quality),
    maxSeconds: minutesOf(v.minutes, s.minutesPerBug) * 60,
  };
}

/** Bugs with a film plan; without --again only those the log has no clip for. */
function bugsToFilm(place: FilmPlace, again: boolean): string[] {
  const bugs = runFiles(place.runDir).bugs;
  if (!existsSync(bugs)) return [];
  const made = new Set(madeClips(logOf(place.runDir), Infinity).map((c) => c.name));
  return readdirSync(bugs).filter((b) => /^B\d{3,6}$/.test(b) && existsSync(join(bugs, b, "film-plan.json")) && (again || !made.has(b))).sort();
}

function jobsOf(place: FilmPlace, v: Values, positionals: string[]): ClipJob[] {
  const [what, arg] = positionals;
  if (what === "bug" && arg) return [bugClipJob(place, arg)];
  if (what === "recording" && arg) {
    if (!v.before || !v.after) throw new Error(USAGE);
    return [recordingClipJob(place, projectPath(arg, "recording"), v.before, v.after, v.name)];
  }
  if (what === undefined) return bugsToFilm(place, !!v.again).map((b) => bugClipJob(place, b));
  throw new Error(USAGE);
}

function report(job: ClipJob, o: ClipOutcome): void {
  const matched = o.checks.length ? `${o.checks.filter((c) => c.page === c.headless).length}/${o.checks.length} state hashes matched` : "no hashes compared";
  if (o.made) console.log(`${job.name}: clip ${o.clip}, ${o.seconds} s, ${matched}`);
  else console.log(`${job.name}: no clip (${o.reason}); ${matched}`);
}

function removeEmptyWorkDir(runDir: string): void {
  const dir = workDirOf(runDir);
  if (existsSync(dir) && readdirSync(dir).length === 0) rmdirSync(dir);
}

async function filmAll(place: FilmPlace, jobs: ClipJob[]): Promise<number> {
  let made = 0;
  for (const job of jobs.slice(0, 10)) {
    const o = await makeClip(job);
    report(job, o);
    if (o.made) made++;
  }
  removeEmptyWorkDir(place.runDir);
  return made;
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: OPTIONS });
  if (values.help) throw new Error(USAGE);
  const place = placeOf(values);
  const missing = filmToolsMissing(join(place.gameDir, "node_modules"));
  if (missing) {
    logFilm(logOf(place.runDir), "film", "skipped", { reason: missing });
    throw new Error(`cannot film: ${missing}`);
  }
  const release = takeFilmLock(place.runDir);
  if (!release) {
    logFilm(logOf(place.runDir), "film", "skipped", { reason: "another film is running" });
    console.log("another film is running; try again when it is done");
    process.exitCode = 3;
    return;
  }
  try {
    await filmLocked(place, values, positionals);
  } finally {
    release();
  }
}

/** With the lock held: clean up after any crashed film, film, then join. */
async function filmLocked(place: FilmPlace, values: Values, positionals: string[]): Promise<void> {
  const left = cleanLeftovers(place.gameDir, workDirOf(place.runDir));
  if (left.processes || left.worktrees) logFilm(logOf(place.runDir), "film", "cleaned", left);
  const jobs = jobsOf(place, values, positionals);
  const made = await filmAll(place, jobs);
  if (jobs.length && !made) process.exitCode = 2;
  if (values["no-join"] || !madeClips(logOf(place.runDir)).length) return;
  const film = await joinFilm(logOf(place.runDir), filmFileOf(place.runDir));
  console.log(`film: ${film.file}, ${film.seconds} s, clips ${film.clips.join(", ")}`);
}

runMain(main);
