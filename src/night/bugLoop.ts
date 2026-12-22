import { basename } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { AgentWorkflowRunOutput } from "@future-agi/omega-core";
import { tallyBugs } from "../bugs/examples.ts";
import { type BugPayload, type BugQueue, type TakenBug } from "../bugs/queue.ts";
import { appendLog, readLog } from "../log/runLog.ts";
import { mustState, readState, saveState, updateState } from "./bugState.ts";
import type { NightContext } from "./bugSteps.ts";
import { type OpenJob, pickJob } from "./order.ts";
import { killStrays } from "./strays.ts";
import { fixerRunsByRule, fixerRunsTonight } from "./tally.ts";
import type { BugWorkflows } from "./workflow.ts";

type Turn = "worked" | "idle" | "capped" | "unavailable";

/** Lease renewal while a bug is worked on; the lease lasts five minutes. */
const RENEW_MS = 60_000;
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

  /** Work on bugs one at a time until the night ends or a stop. At the cap the Fixer stops; the Players go on. */
  async run(until: number, stop: AbortSignal): Promise<void> {
    while (!stop.aborted && Date.now() < until) {
      const turn = await this.turn(stop);
      const s = this.ctx.settings;
      if (turn === "idle" || turn === "capped") await nap(s.bugPollSeconds * 1000, stop);
      if (turn === "unavailable") await nap(s.fixer.retryWaitSeconds * 1000, stop);
    }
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
    const renew = setInterval(() => this.tryRenew(t.leaseId), RENEW_MS);
    renew.unref();
    try {
      const out = await this.flows.run(t.bug, stop);
      return this.settle(t, out);
    } catch (err) {
      this.queue.fail(t.leaseId, err instanceof Error ? err.message : String(err), true, ERROR_RETRY_MS);
      this.log("bug", "error", t.bug, { error: err instanceof Error ? err.message : String(err) });
      return "worked";
    } finally {
      clearInterval(renew);
    }
  }

  private tryRenew(leaseId: string): void {
    try {
      this.queue.renew(leaseId);
    } catch {
      // the lease is gone; the run's end will say so
    }
  }

  /** Close, put back or fail the job, from how the run ended and what the bug state says. */
  private settle(t: TakenBug, out: AgentWorkflowRunOutput): Turn {
    if (out.status === "succeeded") return this.finish(t);
    if (out.status === "waiting") {
      this.queue.defer(t.leaseId, "stopped");
      this.log("bug", "paused", t.bug);
      return "worked";
    }
    const s = mustState(this.ctx.files, t.bug);
    updateState(this.ctx.files, t.bug, { blocked: null });
    if (s.blocked === "unavailable") {
      const waitMs = this.ctx.settings.fixer.retryWaitSeconds * 1000;
      this.queue.defer(t.leaseId, "the model provider was not there (exit 75)", waitMs);
      this.log("bug", "requeued", t.bug, { why: "fixer exit 75", waitSeconds: waitMs / 1000 });
      return "unavailable";
    }
    if (s.blocked === "cap" || s.blocked === "stopped") {
      this.queue.defer(t.leaseId, s.blocked === "cap" ? "Fixer cap reached" : "stopped");
      this.log("bug", "paused", t.bug, { why: s.blocked });
      return s.blocked === "cap" ? "capped" : "worked";
    }
    const failed = out.steps.find((st) => st.status === "failed");
    this.queue.fail(t.leaseId, failed?.error ?? "workflow failed", true, ERROR_RETRY_MS);
    this.log("bug", "error", t.bug, { step: failed?.nodeId ?? null, error: failed?.error ?? null });
    return "worked";
  }

  private finish(t: TakenBug): Turn {
    const s = mustState(this.ctx.files, t.bug);
    const outcome = s.outcome ?? "rejected";
    this.queue.complete(t.leaseId, { outcome, ...(s.commit ? { commit: s.commit } : {}) });
    const removed = this.removeWorktrees(t.bug);
    this.log("bug", outcome, t.bug, { ...(s.commit ? { commit: s.commit } : {}), worktreesRemoved: removed });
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
