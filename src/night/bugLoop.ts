import { basename } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { AgentWorkflowRunOutput } from "@future-agi/omega-core";
import { tallyBugs } from "../bugs/examples.ts";
import { type BugPayload, type BugQueue, type TakenBug } from "../bugs/queue.ts";
import { appendLog, readLog } from "../log/runLog.ts";
import { ERRORS_PER_BUG, errorMessage, errorsOf, isFatal } from "./errors.ts";
import { HeldLease, RENEW_MS } from "./lease.ts";
import { mustState, readState, saveState, updateState } from "./bugState.ts";
import type { NightContext } from "./bugSteps.ts";
import { type OpenJob, pickJob } from "./order.ts";
import { killStrays } from "./strays.ts";
import { fixerRunsByRule, fixerRunsTonight } from "./tally.ts";
import type { BugWorkflows } from "./workflow.ts";

type Turn = "worked" | "idle" | "capped" | { unavailableMs: number };

/** Why the bug loop ended: the night's time is over, a stop (SIGTERM), or nothing is left to do. */
export type LoopEnd = "time-over" | "signal" | "nothing-left";

/** A job whose run failed waits this long before it is taken again, so an error does not spin. */
const ERROR_RETRY_MS = 60_000;

export class BugLoop {
  private readonly ctx: NightContext;
  private readonly queue: BugQueue;
  private readonly flows: BugWorkflows;
  private capLogged = false;

  constructor(ctx: NightContext, queue: BugQueue, flows: BugWorkflows) {
    this.ctx = ctx;
    this.queue = queue;
    this.flows = flows;
  }

  /**
   * Work on bugs one at a time until the night ends, a stop, or nothing is left
   * (`playersDone` and no job open). At the cap the Fixer stops; the Players go on.
   * An error in one turn is logged and the loop goes on.
   */
  async run(until: number, stop: AbortSignal, playersDone: () => boolean = () => false): Promise<LoopEnd> {
    while (!stop.aborted && Date.now() < until) {
      const turn = await this.safeTurn(stop);
      if (turn === "idle" && playersDone() && this.nothingOpen()) return "nothing-left";
      const s = this.ctx.settings;
      if (turn === "idle" || turn === "capped") await nap(s.bugPollSeconds * 1000, stop);
      else if (typeof turn === "object") await nap(turn.unavailableMs, stop);
    }
    return stop.aborted ? "signal" : "time-over";
  }

  private async safeTurn(stop: AbortSignal): Promise<Turn> {
    try {
      return await this.turn(stop);
    } catch (err) {
      if (isFatal(err)) throw err;
      this.log("bug-loop", "error", undefined, { error: errorMessage(err) });
      return "idle";
    }
  }

  /** No job queued (even one waiting out a retry) or held. */
  private nothingOpen(): boolean {
    return !this.queue.jobs().some((j) => j.state === "queued" || j.state === "leased");
  }

  private log(step: string, result: string, bug?: string, data?: Record<string, unknown>): void {
    appendLog(this.ctx.files.log, { step, result, ...(bug ? { bug } : {}), ...(data ? { data } : {}) });
  }

  private atCap(): boolean {
    return fixerRunsTonight(readLog(this.ctx.files.log).entries, this.ctx.night) >= this.ctx.settings.fixer.runsPerNight;
  }

  /** Queued jobs that can be taken now, with what ordering needs. */
  private async openJobs(): Promise<OpenJob[]> {
    const tally = tallyBugs(readLog(this.ctx.files.log).entries);
    const now = Date.now();
    const out: OpenJob[] = [];
    for (const job of this.queue.jobs()) {
      if (job.state !== "queued" || (job.notBefore ?? 0) > now) continue;
      const bug = this.queue.numberOf(job.idempotencyKey);
      const rule = (job.payload as unknown as BugPayload).finding.rule;
      out.push({ key: job.idempotencyKey, bug, rule, count: tally.get(bug)?.count ?? 1, unfinished: await this.flows.unfinished(bug) });
    }
    return out;
  }

  private async choose(): Promise<OpenJob | undefined | "capped"> {
    this.queue.reclaim();
    let open = await this.openJobs();
    if (this.atCap()) {
      if (!this.capLogged) this.log("fix", "cap-reached", undefined, { runsPerNight: this.ctx.settings.fixer.runsPerNight });
      this.capLogged = true;
      open = open.filter((j) => j.unfinished && readState(this.ctx.files, j.bug)?.blocked !== "cap");
      if (!open.length) return "capped";
    }
    return pickJob(open, fixerRunsByRule(readLog(this.ctx.files.log).entries, this.ctx.night));
  }

  private async turn(stop: AbortSignal): Promise<Turn> {
    const job = await this.choose();
    if (job === "capped") return "capped";
    if (!job) return "idle";
    const taken = this.queue.take(job.key);
    if (!taken) return "idle";
    return this.work(taken, stop);
  }

  private startState(t: TakenBug): void {
    if (!readState(this.ctx.files, t.bug)) saveState(this.ctx.files, { bug: t.bug, key: t.item.idempotencyKey, payload: t.payload });
  }

  private async work(t: TakenBug, stop: AbortSignal): Promise<Turn> {
    this.startState(t);
    const resumeAt = await this.flows.nextStep(t.bug);
    this.log("bug", resumeAt ? "resume" : "begin", t.bug, resumeAt ? { at: resumeAt } : { key: t.item.idempotencyKey });
    const lease = new HeldLease(this.queue, t, (result, data) => this.log("lease", result, t.bug, data));
    lease.start(this.renewMs);
    try {
      const out = await this.flows.run(t.bug, stop);
      return this.settle(t, lease, out);
    } catch (err) {
      if (isFatal(err)) throw err;
      this.failBug(t, lease, errorMessage(err), null);
      return "worked";
    } finally {
      lease.stop();
    }
  }

  /** Lease renewal interval, and the wait before a bug that failed is taken again; tests make them short. */
  renewMs = RENEW_MS;
  errorRetryMs = ERROR_RETRY_MS;

  /**
   * Log the error with its message; put the job back to try later, or after
   * ERRORS_PER_BUG errors put the bug aside for the night. The night goes on either way.
   */
  private failBug(t: TakenBug, lease: HeldLease, error: string, step: string | null): void {
    this.log("bug", "error", t.bug, { step, error });
    const aside = errorsOf(readLog(this.ctx.files.log).entries, t.bug) >= ERRORS_PER_BUG;
    lease.settle((id) => this.queue.fail(id, error, !aside, aside ? 0 : this.errorRetryMs));
    if (!aside) return;
    if (readState(this.ctx.files, t.bug)) updateState(this.ctx.files, t.bug, { outcome: "set-aside" });
    this.log("bug", "set-aside", t.bug, { errors: ERRORS_PER_BUG, error });
  }

  /** Close, put back or fail the job, from how the run ended and what the bug state says. */
  private settle(t: TakenBug, lease: HeldLease, out: AgentWorkflowRunOutput): Turn {
    if (out.status === "succeeded") return this.finish(t, lease);
    if (out.status === "waiting") {
      lease.settle((id) => this.queue.defer(id, "stopped"));
      this.log("bug", "paused", t.bug);
      return "worked";
    }
    const s = mustState(this.ctx.files, t.bug);
    updateState(this.ctx.files, t.bug, { blocked: null });
    if (s.blocked === "unavailable") return this.requeueUnavailable(t, lease, s.waitSeconds ?? this.ctx.settings.fixer.retryWaitSeconds, s.why ?? "provider unavailable");
    if (s.blocked === "cap" || s.blocked === "stopped") {
      lease.settle((id) => this.queue.defer(id, s.blocked === "cap" ? "Fixer cap reached" : "stopped"));
      this.log("bug", "paused", t.bug, { why: s.blocked });
      return s.blocked === "cap" ? "capped" : "worked";
    }
    const failed = out.steps.find((st) => st.status === "failed");
    this.failBug(t, lease, failed?.error ?? "workflow failed", failed?.nodeId ?? null);
    return "worked";
  }

  /** The provider or the Referee was not there: back in the queue without using an attempt, after a wait. */
  private requeueUnavailable(t: TakenBug, lease: HeldLease, waitSeconds: number, why: string): Turn {
    const waitMs = waitSeconds * 1000;
    lease.settle((id) => this.queue.defer(id, why, waitMs));
    this.log("bug", "requeued", t.bug, { why, waitSeconds });
    return { unavailableMs: waitMs };
  }

  /**
   * Log the outcome, then complete the job. The line goes first: a kill in between
   * leaves the job open, and the next turn finds the line and only completes it. A
   * job done with no outcome line would show as open in the report. A bug whose
   * commit exists is completed even after its lease ran out.
   */
  private finish(t: TakenBug, lease: HeldLease): Turn {
    const s = mustState(this.ctx.files, t.bug);
    const outcome = s.outcome ?? "rejected";
    const removed = this.removeWorktrees(t.bug);
    const logged = readLog(this.ctx.files.log).entries.some((e) => e.step === "bug" && e.bug === t.bug && e.result === outcome);
    if (!logged) this.log("bug", outcome, t.bug, { ...(s.commit ? { commit: s.commit } : {}), worktreesRemoved: removed });
    const done = lease.settle((id) => this.queue.complete(id, { outcome, ...(s.commit ? { commit: s.commit } : {}) }));
    if (!done) this.log("lease", "not-completed", t.bug, { queue: "held by another process" });
    return "worked";
  }

  /** No worktree is left behind when a bug is finished. */
  removeWorktrees(bug: string): number {
    return removeWorktrees(this.ctx, (p) => basename(p).startsWith(`${bug}-`));
  }
}

/** Remove the worktrees under the run folder that `pick` chooses, stopping any Fixer still working in one first. */
export function removeWorktrees(ctx: NightContext, pick: (path: string) => boolean): number {
  const paths = ctx.repo.worktreesUnder(ctx.files.worktrees).filter(pick);
  for (const p of paths) {
    killStrays(p);
    ctx.repo.removeWorktree(p);
  }
  return paths.length;
}

async function nap(ms: number, stop: AbortSignal): Promise<void> {
  try {
    await sleep(ms, undefined, { signal: stop });
  } catch {
    // stopped
  }
}
