import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { tallyBugs } from "../bugs/examples.ts";
import { compute } from "../compute/pool.ts";
import { type LogEntry, appendLog, readLog } from "../log/runLog.ts";
import type { Recording } from "../record/recording.ts";
import type { Finding } from "../rules/types.ts";
import { codeAround } from "../referee/context.ts";
import { DEFAULT_SHRINK_LIMITS, sameBug } from "../shrink/shrink.ts";
import { type BugState, type Blocked, type Outcome, bugDir, mustState, readRecording, updateState } from "./bugState.ts";
import type { RunFiles } from "./files.ts";
import { type FixerResult, LIMIT_ERROR_RE, runFixer } from "./fixer.ts";
import { type GameRepo, bugLine, bugOfMessage } from "./gameRepo.ts";
import { bugLabel, splitJobKey } from "../bugs/rounds.ts";
import { fixerPrompt } from "./prompt.ts";
import type { NightSettings } from "./settings.ts";
import { FIX_FOLDERS, type Judge } from "./steps/judge.ts";
import type { FilmCrew } from "./steps/film.ts";
import { type Referee, type RefereeAnswer, RefereeOffSchemaError, RefereeUnavailableError } from "./steps/referee.ts";
import { UNAVAILABLE, failsInARow, retryAfter } from "../referee/retry.ts";
import { killStrays } from "./strays.ts";
import { LOG, type NightInfo, fixerRunsTonight, fixerStartsFor, judgedAttempts, lastRejection, verdictOfLastRun } from "./tally.ts";

/** Everything a step needs about tonight. */
export interface NightContext {
  settings: NightSettings;
  files: RunFiles;
  repo: GameRepo;
  /** playtest/<date> */
  branch: string;
  night: NightInfo;
  referee: Referee;
  judge: Judge;
  film: FilmCrew;
  /** Fires on SIGTERM: a running Fixer is stopped. */
  stop: AbortSignal;
}

/** What each step hands the next: the bug, and whether to go on. */
export interface StepOut {
  bug: string;
  next: "go" | "stop" | "again";
  [k: string]: string;
}

/** A step stopped without an answer; the bug state says why. */
export class StepBlockedError extends Error {
  readonly code = "step_blocked";
}

function block(ctx: NightContext, bug: string, why: Blocked): never {
  updateState(ctx.files, bug, { blocked: why });
  throw new StepBlockedError(`${bug}: ${why}`);
}

const log = (ctx: NightContext, step: string, result: string, bug: string, data?: Record<string, unknown>, session?: string) =>
  appendLog(ctx.files.log, { step, result, bug, ...(data ? { data } : {}), ...(session ? { session } : {}) });

function close(ctx: NightContext, s: BugState, outcome: Outcome): StepOut {
  updateState(ctx.files, s.bug, { outcome });
  return { bug: s.bug, next: "stop", outcome: String(outcome) };
}

/** The finding the recording gives on a checkout, if it is the same bug. Replayed in a worker thread. */
async function breaksOn(checkout: string, rec: Recording, want: Finding): Promise<Finding | null> {
  const findings = await compute({ kind: "findings", checkout, recording: rec });
  return findings.find((f) => sameBug(want, f, DEFAULT_SHRINK_LIMITS.sameMetres)) ?? null;
}


/** The first commit tonight after which the recording no longer breaks the rule. */
async function fixedBy(ctx: NightContext, rec: Recording, want: Finding): Promise<{ by: string | null; commit: string | null }> {
  for (const sha of ctx.repo.commitsSince(ctx.settings.game.baseCommit, ctx.branch)) {
    const wt = join(ctx.files.worktrees, `check-${sha.slice(0, 12)}`);
    ctx.repo.addDetached(wt, sha);
    try {
      if (!(await breaksOn(wt, rec, want))) return { by: bugOfMessage(ctx.repo.message(sha)), commit: sha };
    } finally {
      ctx.repo.removeWorktree(wt);
    }
  }
  return { by: null, commit: null };
}

/**
 * Replay on the tip of playtest/<date>. When the rule no longer breaks there, log
 * "already fixed" with the bug whose commit did it and close the bug. Else the tip's finding.
 * The closing commit is that commit, or the tip when none of tonight's commits is found;
 * a later sighting on a version that holds it reopens the bug.
 */
async function onTip(ctx: NightContext, s: BugState, rec: Recording, want: Finding, before: string): Promise<Finding | StepOut> {
  const now = await breaksOn(ctx.repo.dir, rec, want);
  if (now) return now;
  const by = await fixedBy(ctx, rec, want);
  const commit = by.commit ?? ctx.repo.sha(ctx.branch);
  log(ctx, "already-fixed", "closed", s.bug, { before, by: by.by, commit, key: splitJobKey(s.key).key });
  updateState(ctx.files, s.bug, { commit });
  return close(ctx, s, "already-fixed");
}

const isOut = (v: Finding | StepOut): v is StepOut => "next" in v;

interface Source {
  recording: string;
  want: Finding;
}

/** The recordings to shrink from, best first: the log's best example (earliest finding), then the job's first one. */
export function shrinkSources(entries: readonly LogEntry[], s: BugState): Source[] {
  const p = s.payload;
  const best = tallyBugs(entries).get(s.bug)?.best;
  const first = { recording: p.recording, want: p.finding };
  if (!best || (best.recording === p.recording && best.time === p.finding.time)) return [first];
  return [{ recording: best.recording, want: { ...p.finding, time: best.time, position: { x: best.x, z: best.z } } }, first];
}

/** The first source that still breaks on the tip, with the finding it gives there. The shrinker cuts it right after that finding first. */
async function pickSource(ctx: NightContext, s: BugState): Promise<{ rec: Recording; finding: Finding } | null> {
  for (const src of shrinkSources(readLog(ctx.files.log).entries, s)) {
    const rec = readRecording(src.recording);
    const f = await breaksOn(ctx.repo.dir, rec, src.want);
    if (f) return { rec, finding: f };
  }
  return null;
}

export async function shrinkStep(ctx: NightContext, bug: string): Promise<StepOut> {
  const s = mustState(ctx.files, bug);
  log(ctx, "shrink", "start", bug);
  const picked = await pickSource(ctx, s);
  if (!picked) {
    const tip = await onTip(ctx, s, readRecording(s.payload.recording), s.payload.finding, "shrink");
    if (isOut(tip)) return tip;
    throw new Error(`${bug}: the recording broke the rule on the tip only on the second replay`);
  }
  const r = await compute({ kind: "shrink", checkout: ctx.repo.dir, recording: picked.rec, finding: picked.finding, limits: ctx.settings.shrink });
  const file = join(bugDir(ctx.files, bug), "shrunk.json");
  writeFileSync(file, `${JSON.stringify(r.recording)}\n`);
  updateState(ctx.files, bug, { shrunk: file, finding: r.finding });
  const measured = { rule: r.finding.rule, findingSeconds: r.finding.seconds, detail: r.finding.detail };
  const data = { seed: picked.rec.seed, findingTime: picked.finding.time, ...measured, stepsBefore: r.stepsBefore, stepsAfter: r.stepsAfter, replays: r.replays, seconds: Math.round(r.seconds * 10) / 10, stoppedBy: r.stoppedBy };
  log(ctx, "shrink", "done", bug, data);
  return { bug, next: "go" };
}

/**
 * The Referee call failed: no verdict. Log "referee unavailable" with the error and
 * put the bug back, no attempt used, to try again after a minute, or ten minutes
 * once three calls in a row (any bugs) have failed.
 */
const REFEREE_UNAVAILABLE = "referee unavailable";
export const REFEREE_OFF_SCHEMA = "referee answer off the schema";
/** Rounds of answers off the schema (two asks each) a bug gets before it is closed as "needs V". */
export const REFEREE_SCHEMA_TRIES = 3;

function refereeUnavailable(ctx: NightContext, bug: string, error: string, why = REFEREE_UNAVAILABLE, extra: Record<string, unknown> = {}): never {
  const inARow = failsInARow(readLog(ctx.files.log).entries, "referee") + 1;
  const wait = retryAfter(inARow);
  log(ctx, "referee", UNAVAILABLE, bug, { reason: why, error, ...extra, inARow, ...wait });
  updateState(ctx.files, bug, { waitSeconds: wait.waitSeconds, why });
  block(ctx, bug, "unavailable");
}

/**
 * The Referee answered off the schema twice: no verdict, so like a failed call the bug
 * goes back to wait, with the start of each answer in the log. The third time, it is
 * closed as "needs V" with that reason.
 */
function refereeOffSchema(ctx: NightContext, s: BugState, e: RefereeOffSchemaError): StepOut {
  const earlier = readLog(ctx.files.log).entries.filter((x) => x.step === "referee" && x.bug === s.bug && x.result === UNAVAILABLE && x.data?.reason === REFEREE_OFF_SCHEMA).length;
  const tries = earlier + 1;
  if (tries < REFEREE_SCHEMA_TRIES) refereeUnavailable(ctx, s.bug, e.message, REFEREE_OFF_SCHEMA, { answers: e.answers, tries });
  const reason = `the Referee's answers did not match the schema in ${tries} tries of two asks each`;
  log(ctx, "referee", "needs V", s.bug, { reason, answers: e.answers, tries });
  return close(ctx, s, "needs-v");
}

export async function refereeStep(ctx: NightContext, bug: string): Promise<StepOut> {
  const s = mustState(ctx.files, bug);
  const p = s.payload;
  const finding = s.finding ?? p.finding;
  const map = await compute({ kind: "place-map", checkout: ctx.repo.dir, recording: readRecording(s.shrunk ?? p.recording), finding });
  const code = codeAround(ctx.repo.dir, finding, p.situation.before);
  let a: RefereeAnswer;
  try {
    a = await ctx.referee.decide({ bug, finding, situation: p.situation, seed: p.seed, night: p.night, style: p.style, code, map });
  } catch (e) {
    if (e instanceof RefereeOffSchemaError) return refereeOffSchema(ctx, s, e);
    if (!(e instanceof RefereeUnavailableError)) throw e;
    refereeUnavailable(ctx, bug, e.message);
  }
  log(ctx, "referee", a.verdict, bug, { reason: a.reason });
  if (a.verdict === "bug") return { bug, next: "go" };
  return close(ctx, s, a.verdict === "intended" ? "not-a-bug" : "needs-v");
}

interface FixPlan {
  attempt: number;
  run: string;
  worktree: string;
  base: string;
}

/** A fresh worktree for this attempt: strays of a killed run stopped, the half-made one removed. */
function prepareWorktree(ctx: NightContext, s: BugState, plan: FixPlan): string {
  // The bug's earlier attempt holds its branch; remove it (and any Fixer still in it) first.
  const mine = ctx.repo.worktreesUnder(ctx.files.worktrees).filter((p) => basename(p).startsWith(`${s.bug}-`));
  for (const p of mine) {
    const killed = killStrays(p);
    if (killed.length) log(ctx, "fix", "strays-killed", s.bug, { pids: killed });
    ctx.repo.removeWorktree(p);
  }
  ctx.repo.addWorktree(plan.worktree, `${ctx.branch}-${s.bug}`, plan.base);
  const dir = join(plan.worktree, ".playtest");
  mkdirSync(dir, { recursive: true });
  const rec = join(dir, `${s.bug}.json`);
  copyFileSync(s.shrunk!, rec);
  return rec;
}

function writePrompt(ctx: NightContext, s: BugState, plan: FixPlan, rec: string): string {
  const p = s.payload;
  const file = join(bugDir(ctx.files, s.bug), `prompt-${plan.run}.md`);
  const rejection = plan.attempt > 1 ? lastRejection(readLog(ctx.files.log).entries, s.bug) : null;
  const text = fixerPrompt({
    bug: s.bug, finding: s.finding!, situation: p.situation, seed: p.seed, night: p.night, style: p.style,
    steps: readRecording(s.shrunk!).steps, worktree: plan.worktree, recording: rec,
    attempt: plan.attempt, attempts: ctx.settings.fixer.attemptsPerBug, rejection,
  });
  writeFileSync(file, text);
  return file;
}

/** Stop before the Fixer when the bug is out of attempts or the night is at its cap. */
function planFix(ctx: NightContext, s: BugState): FixPlan | StepOut {
  const entries = readLog(ctx.files.log).entries;
  const judged = judgedAttempts(entries, s.bug);
  if (judged >= ctx.settings.fixer.attemptsPerBug) return close(ctx, s, "out-of-attempts");
  if (fixerRunsTonight(entries, ctx.night) >= ctx.settings.fixer.runsPerNight) {
    log(ctx, "fix", "cap", s.bug, { runsPerNight: ctx.settings.fixer.runsPerNight });
    block(ctx, s.bug, "cap");
  }
  const attempt = judged + 1;
  return { attempt, run: `${s.bug}-r${fixerStartsFor(entries, s.bug) + 1}`, worktree: join(ctx.files.worktrees, `${s.bug}-a${attempt}`), base: ctx.repo.sha(ctx.branch) };
}

function logFixEnd(ctx: NightContext, bug: string, run: string, r: FixerResult): void {
  const data = {
    run, exitCode: r.exitCode, seconds: Math.round(r.seconds), outcome: r.outcome, changed: r.changed, usage: r.usage,
    ...(r.error ? { error: r.error } : {}), ...(r.status === "unavailable" ? { waitSeconds: r.waitSeconds, usageLimit: LIMIT_ERROR_RE.test(r.error ?? "") } : {}),
  };
  log(ctx, "fix", r.status, bug, data, r.sessionId ?? undefined);
}

/** How the last Fixer run of the bug ended, from the log. */
function lastFixEnd(entries: readonly LogEntry[], bug: string): LogEntry | undefined {
  return entries.findLast((e) => e.step === LOG.fix && e.bug === bug && ["done", "failed", "timed_out", "cancelled", "unavailable"].includes(e.result));
}

/**
 * The Tirion session to resume: the last run lost its provider, the worktree of
 * this attempt still holds its change, and that session was not resumed before.
 */
export function sessionToResume(ctx: NightContext, s: BugState, plan: FixPlan): string | null {
  const last = lastFixEnd(readLog(ctx.files.log).entries, s.bug);
  if (last?.result !== "unavailable" || !last.session || last.session === s.resumed) return null;
  if (s.worktree !== plan.worktree || !s.base || !existsSync(plan.worktree)) return null;
  const changed = ctx.repo.changedFiles(plan.worktree, s.base).filter((f) => f !== "node_modules");
  return changed.length ? last.session : null;
}

/** The worktree for this run: the one with the change when resuming, else a fresh one. Returns the recording inside it. */
function worktreeFor(ctx: NightContext, s: BugState, plan: FixPlan, resume: string | null): string {
  if (!resume) return prepareWorktree(ctx, s, plan);
  plan.base = s.base!;
  return join(plan.worktree, ".playtest", `${s.bug}.json`);
}

export async function fixStep(ctx: NightContext, bug: string): Promise<StepOut> {
  let s = updateState(ctx.files, bug, { blocked: null });
  const tip = await onTip(ctx, s, readRecording(s.shrunk!), s.finding!, "fix");
  if (isOut(tip)) return tip;
  const plan = planFix(ctx, s);
  if ("next" in plan) return plan;
  const resume = sessionToResume(ctx, s, plan);
  const rec = worktreeFor(ctx, s, plan, resume);
  const promptFile = writePrompt(ctx, s, plan, rec);
  s = updateState(ctx.files, bug, { worktree: plan.worktree, base: plan.base, ...(resume ? { resumed: resume } : {}) });
  log(ctx, LOG.fix, "start", bug, { run: plan.run, attempt: plan.attempt, rule: s.payload.finding.rule, worktree: plan.worktree, ...(resume ? { resume } : {}) });
  const r = await runFixer({ bug, worktree: plan.worktree, promptFile, settings: ctx.settings.fixer, signal: ctx.stop, ...(resume ? { resume } : {}) });
  logFixEnd(ctx, bug, plan.run, r);
  if (r.status === "unavailable") {
    updateState(ctx.files, bug, { waitSeconds: r.waitSeconds, why: "provider unavailable" });
    block(ctx, bug, "unavailable");
  }
  if (r.status === "cancelled") block(ctx, bug, "stopped");
  updateState(ctx.files, bug, { changed: r.changed, ...(r.sessionId ? { session: r.sessionId } : {}) });
  return { bug, next: "go" };
}

export async function judgeStep(ctx: NightContext, bug: string): Promise<StepOut> {
  const s = mustState(ctx.files, bug);
  // Killed after the verdict line and before the checkpoint: use that verdict, so the attempt counts once.
  let v = verdictOfLastRun(readLog(ctx.files.log).entries, bug);
  if (!v) {
    const j = await ctx.judge.judge({ bug, repo: ctx.repo, base: s.base!, worktree: s.worktree!, recording: readRecording(s.shrunk!), finding: s.finding!, scratch: ctx.files.worktrees });
    log(ctx, LOG.judge, j.accepted ? "accepted" : "rejected", bug, { reason: j.reason, checks: j.checks });
    v = j;
  }
  if (v.accepted) return { bug, next: "go" };
  const used = judgedAttempts(readLog(ctx.files.log).entries, bug);
  if (used >= ctx.settings.fixer.attemptsPerBug) updateState(ctx.files, bug, { outcome: "rejected" });
  return { bug, next: "again", reason: v.reason };
}

function commitMessage(s: BugState): string {
  const p = s.payload;
  const changed = s.changed ?? "no description";
  return [
    `Fix ${bugLabel(s.bug)}, ${p.finding.rule}: ${changed.slice(0, 60)}`,
    "",
    bugLine(s.bug),
    `Rule: ${p.finding.rule}`,
    `Seed: ${p.seed}`,
    `Night: ${p.night}`,
    `Fixer: ${changed}`,
    ...(s.session ? [`Tirion session: ${s.session}`] : []),
  ].join("\n");
}

/** The worktree's commit for this bug, made now unless a run before a crash made it already. */
function worktreeCommit(ctx: NightContext, s: BugState): string {
  const head = ctx.repo.sha("HEAD", s.worktree!);
  if (head !== s.base && ctx.repo.message(head).split("\n").includes(bugLine(s.bug))) return head;
  return ctx.repo.commit(s.worktree!, [...FIX_FOLDERS], commitMessage(s));
}

export async function commitStep(ctx: NightContext, bug: string): Promise<StepOut> {
  const s = mustState(ctx.files, bug);
  const already = ctx.repo.findBugCommit(ctx.branch, bug);
  if (already) {
    log(ctx, "commit", "already", bug, { commit: already, branch: ctx.branch });
    updateState(ctx.files, bug, { commit: already });
    return { bug, next: "go" };
  }
  const oldTip = ctx.repo.sha(ctx.branch);
  const sha = worktreeCommit(ctx, s);
  if (ctx.repo.sha(`${sha}^`) !== oldTip) throw new Error(`${bug}: ${ctx.branch} moved since the fix began; not committing`);
  ctx.repo.advance(ctx.branch, sha, oldTip);
  updateState(ctx.files, bug, { commit: sha });
  log(ctx, "commit", "done", bug, { commit: sha, branch: ctx.branch });
  return { bug, next: "go" };
}

export async function filmStep(ctx: NightContext, bug: string): Promise<StepOut> {
  const s = mustState(ctx.files, bug);
  const before = ctx.repo.sha(`${s.commit!}^`);
  const r = await ctx.film.film({ bug, bugDir: bugDir(ctx.files, bug), recording: s.shrunk!, before, after: s.commit! });
  log(ctx, "film", r.filmed ? "done" : "planned", bug, { file: r.file });
  updateState(ctx.files, bug, { outcome: "committed" });
  return { bug, next: "go" };
}
