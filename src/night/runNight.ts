import { mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import { fullJudge } from "../judge/judge.ts";
import type { ModelProvider } from "@future-agi/omega-core";
import { coachFor, savedStyles } from "../coach/night.ts";
import { claudeProvider } from "../referee/claudeProvider.ts";
import { agentReferee } from "../referee/referee.ts";
import { BugQueue } from "../bugs/queue.ts";
import { type LogEntry, appendLog, readLog, startHeartbeat } from "../log/runLog.ts";
import { BugLoop, removeWorktrees } from "./bugLoop.ts";
import type { NightContext } from "./bugSteps.ts";
import { type RunFiles, runFiles } from "./files.ts";
import { errorMessage } from "./errors.ts";
import { GameRepo } from "./gameRepo.ts";
import { projectPath } from "../safety/paths.ts";
import { takeLock } from "./lock.ts";
import { Players, playedSoFar } from "./players.ts";
import { type NightSettings, loadSettings } from "./settings.ts";
import { loadFilmSettings } from "../film/settings.ts";
import { type NightFilms, finishFilms, nightFilms, redoFilms } from "./steps/film.ts";
import { simpleJudge } from "./steps/judge.ts";
import { simpleReferee } from "./steps/referee.ts";
import { LOG, type NightInfo, openNight } from "./tally.ts";
import { BugWorkflows } from "./workflow.ts";

export interface NightOptions {
  settingsFile: string;
  hours: number;
  /** Overrides the settings' player threads. */
  workers?: number;
  /** Fires to stop cleanly (SIGTERM). */
  stop: AbortSignal;
  /** Heartbeat interval; a minute unless a test asks for less. */
  heartbeatMs?: number;
}

/** The night's film crew from the settings' "film" part; after a restart the films not made yet are asked for again. */
function filmsOf(o: NightOptions, settings: NightSettings, files: RunFiles, entries: readonly LogEntry[]): NightFilms {
  const films = nightFilms({ runDir: files.dir, gameDir: settings.game.dir, log: files.log, film: loadFilmSettings(o.settingsFile), stop: o.stop });
  const redo = redoFilms(films, files.dir, entries);
  if (redo.length) appendLog(files.log, { step: "film", result: "resume", data: { bugs: redo } });
  return films;
}

/** Why an orderly night ended. Only "signal" leaves the night open, so the same command continues it. */
export type StopReason = "time-over" | "signal" | "nothing-left";

/**
 * Write "night crashed" with the message to the run log of the settings file's run folder
 * (or night/ when the settings cannot be read), so a crash is never only on a hidden stderr.
 */
export function logCrash(settingsFile: string, err: unknown): string | null {
  let dir = "night";
  try {
    dir = loadSettings(settingsFile).runDir;
  } catch {
    // bad settings: the default run folder
  }
  try {
    const log = runFiles(projectPath(dir, "run folder")).log;
    appendLog(log, { step: LOG.night, result: "crashed", data: { error: errorMessage(err) } });
    return log;
  } catch {
    return null; // the disk may be full: stderr is all that is left
  }
}

/** The open night, or a new one starting now. Restarted with the same command, the same night goes on. */
function nightOf(files: RunFiles, hours: number, fixer: NightSettings["fixer"]): NightInfo {
  const now = new Date();
  const open = openNight(readLog(files.log).entries, now);
  const caps = { runsPerNight: fixer.runsPerNight, attemptsPerBug: fixer.attemptsPerBug };
  if (open) {
    appendLog(files.log, { step: LOG.night, result: "resume", data: { date: open.date, endsAt: open.endsAt, ...caps } });
    return open;
  }
  const endsAt = new Date(now.getTime() + hours * 3_600_000).toISOString();
  appendLog(files.log, { step: LOG.night, result: "start", data: { date: now.toISOString().slice(0, 10), endsAt, hours, ...caps } });
  const started = openNight(readLog(files.log).entries, now);
  if (!started) throw new Error("the night's start line could not be read back from the log");
  return started;
}

/** Remove half-made and leftover worktrees; keep those of bugs whose run will resume past "fix". */
async function cleanWorktrees(ctx: NightContext, flows: BugWorkflows): Promise<void> {
  const keep = new Set<string>();
  for (const p of ctx.repo.worktreesUnder(ctx.files.worktrees)) {
    const bug = /^(B\d{3,6}(?:r\d{1,2})?)-a\d+$/.exec(basename(p))?.[1];
    if (bug && (await flows.unfinished(bug))) keep.add(p);
  }
  const removed = removeWorktrees(ctx, (p) => !keep.has(p));
  if (removed) appendLog(ctx.files.log, { step: "worktrees", result: "cleaned", data: { removed, kept: keep.size } });
}

/** The one ModelProvider of the night's agents: the Referee and the Coach. */
export function providerOf(settings: NightSettings, files: RunFiles): ModelProvider {
  const c = settings.crew;
  return claudeProvider({ model: c.agentModel, scratch: join(files.dir, "agent-scratch"), timeoutMs: c.agentSeconds * 1000 });
}

/** The Judge and Referee the settings ask for. */
function crewOf(settings: NightSettings, provider: ModelProvider): Pick<NightContext, "judge" | "referee"> {
  const c = settings.crew;
  return {
    judge: c.judge === "simple" ? simpleJudge : fullJudge({ nights: c.judgeNights, variations: c.judgeVariations, workers: c.judgeWorkers, styles: settings.players.styles, nightNumbers: settings.players.nights }),
    referee: c.referee === "simple" ? simpleReferee : agentReferee(provider),
  };
}

function prepare(settings: NightSettings, files: RunFiles): void {
  for (const d of [files.dir, files.bugs, files.worktrees, files.recordings, files.omegaHome]) mkdirSync(d, { recursive: true });
  process.env.OMEGA_HOME = files.omegaHome; // Omega's store key stays in the run folder
  if (settings.players.workers < 1) throw new Error("at least one player thread");
}

/**
 * One night: Players in worker threads fill the queue; bugs are worked on one at
 * a time through the Omega workflow. Ends at the night's end time or on stop.
 */
export async function runNight(o: NightOptions): Promise<StopReason> {
  const settings = loadSettings(o.settingsFile);
  if (o.workers !== undefined) settings.players.workers = o.workers;
  const files = runFiles(settings.runDir);
  prepare(settings, files);
  const lock = takeLock(files.lock);
  const repo = new GameRepo(settings.game.dir);
  const contains = (version: string, commit: string): boolean => repo.contains(version, commit);
  const queue = new BugQueue({ filePath: files.queue, logPath: files.log, contains });
  let players: Players | null = null;
  // The heartbeat runs from here to the end, whatever else runs: long work is in worker threads.
  const stopBeat = startHeartbeat(files.log, () => ({ nights: players?.played ?? 0 }), o.heartbeatMs);
  try {
    if (lock.tookOverFrom !== null) appendLog(files.log, { step: "lock", result: "taken-over", data: { deadPid: lock.tookOverFrom } });
    const night = nightOf(files, o.hours, settings.fixer);
    const branch = `playtest/${night.date}`;
    repo.useNightBranch(branch, settings.game.baseCommit);
    await repo.addExcludes();
    const provider = providerOf(settings, files);
    const films = filmsOf(o, settings, files, readLog(files.log).entries);
    const ctx: NightContext = { settings, files, repo, branch, night, ...crewOf(settings, provider), film: films.crew, stop: o.stop };
    const flows = new BugWorkflows(ctx, files.runs);
    await cleanWorktrees(ctx, flows);
    const entries = readLog(files.log).entries;
    const saved = savedStyles(settings, files);
    const p = new Players({ settings: settings.players, files, gameDir: repo.dir, queue, start: playedSoFar(entries), contains, ...saved });
    players = p;
    const until = Date.parse(night.endsAt);
    const stopCoach = coachFor({ settings, files, night, provider, queue, players: p, saved: saved.extraStyles }).start(until, o.stop, () => p.done);
    const [, loopEnd] = await Promise.all([p.run(until, o.stop), new BugLoop(ctx, queue, flows).run(until, o.stop, () => p.done)]).finally(stopCoach);
    const reason: StopReason = o.stop.aborted ? "signal" : Date.now() >= until ? "time-over" : loopEnd;
    // Films running at the end get up to their own limit; then the night's film is joined, unless the night goes on.
    await finishFilms(films, files.dir, files.log, reason !== "signal");
    appendLog(files.log, { step: LOG.night, result: "stop", data: { reason, nights: p.played } });
    return reason;
  } finally {
    stopBeat();
    queue.close();
    lock.release();
  }
}
