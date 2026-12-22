import { mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import { fullJudge } from "../judge/judge.ts";
import { claudeProvider } from "../referee/claudeProvider.ts";
import { agentReferee } from "../referee/referee.ts";
import { BugQueue } from "../bugs/queue.ts";
import { appendLog, readLog, startHeartbeat } from "../log/runLog.ts";
import { BugLoop, removeWorktrees } from "./bugLoop.ts";
import type { NightContext } from "./bugSteps.ts";
import { type RunFiles, runFiles } from "./files.ts";
import { GameRepo } from "./gameRepo.ts";
import { takeLock } from "./lock.ts";
import { Players, playedSoFar } from "./players.ts";
import { type NightSettings, loadSettings } from "./settings.ts";
import { simpleFilmCrew } from "./steps/film.ts";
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
}

/** The open night, or a new one starting now. Restarted with the same command, the same night goes on. */
function nightOf(files: RunFiles, hours: number): NightInfo {
  const now = new Date();
  const open = openNight(readLog(files.log).entries, now);
  if (open) {
    appendLog(files.log, { step: LOG.night, result: "resume", data: { date: open.date, endsAt: open.endsAt } });
    return open;
  }
  const endsAt = new Date(now.getTime() + hours * 3_600_000).toISOString();
  appendLog(files.log, { step: LOG.night, result: "start", data: { date: now.toISOString().slice(0, 10), endsAt, hours } });
  const started = openNight(readLog(files.log).entries, now);
  if (!started) throw new Error("the night's start line could not be read back from the log");
  return started;
}

/** Remove half-made and leftover worktrees; keep those of bugs whose run will resume past "fix". */
async function cleanWorktrees(ctx: NightContext, flows: BugWorkflows): Promise<void> {
  const keep = new Set<string>();
  for (const p of ctx.repo.worktreesUnder(ctx.files.worktrees)) {
    const bug = /^(B\d{3,6})-a\d+$/.exec(basename(p))?.[1];
    if (bug && (await flows.unfinished(bug))) keep.add(p);
  }
  const removed = removeWorktrees(ctx, (p) => !keep.has(p));
  if (removed) appendLog(ctx.files.log, { step: "worktrees", result: "cleaned", data: { removed, kept: keep.size } });
}

/** The Judge and Referee the settings ask for. */
function crewOf(settings: NightSettings, files: RunFiles): Pick<NightContext, "judge" | "referee"> {
  const c = settings.crew;
  const provider = claudeProvider({ model: c.agentModel, scratch: join(files.dir, "agent-scratch"), timeoutMs: c.agentSeconds * 1000 });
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
export async function runNight(o: NightOptions): Promise<void> {
  const settings = loadSettings(o.settingsFile);
  if (o.workers !== undefined) settings.players.workers = o.workers;
  const files = runFiles(settings.runDir);
  prepare(settings, files);
  const lock = takeLock(files.lock);
  const queue = new BugQueue({ filePath: files.queue, logPath: files.log });
  let stopBeat = () => {};
  try {
    if (lock.tookOverFrom !== null) appendLog(files.log, { step: "lock", result: "taken-over", data: { deadPid: lock.tookOverFrom } });
    const night = nightOf(files, o.hours);
    const repo = new GameRepo(settings.game.dir);
    const branch = `playtest/${night.date}`;
    repo.useNightBranch(branch, settings.game.baseCommit);
    await repo.addExcludes();
    const ctx: NightContext = { settings, files, repo, branch, night, ...crewOf(settings, files), film: simpleFilmCrew, stop: o.stop };
    const flows = new BugWorkflows(ctx, files.runs);
    await cleanWorktrees(ctx, flows);
    const players = new Players({ settings: settings.players, files, gameDir: repo.dir, queue, start: playedSoFar(readLog(files.log).entries) });
    stopBeat = startHeartbeat(files.log, () => ({ nights: players.played }));
    const until = Date.parse(night.endsAt);
    await Promise.all([players.run(until, o.stop), new BugLoop(ctx, queue, flows).run(until, o.stop)]);
    appendLog(files.log, { step: LOG.night, result: Date.now() >= until ? "end" : "stop", data: { nights: players.played } });
  } finally {
    stopBeat();
    queue.close();
    lock.release();
  }
}
