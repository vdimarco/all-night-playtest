import type { BugQueue, TakenBug } from "../bugs/queue.ts";

/** How often the lease is renewed while a bug is worked on; the lease lasts five minutes. */
export const RENEW_MS = 60_000;

export type LeaseLog = (result: string, data: Record<string, unknown>) => void;

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * The lease of the bug being worked on. Renewed on a timer for as long as the
 * work goes on; when it is lost anyway (it expired), it is taken back if the
 * bug is still ours. Settling the job (complete, fail, defer) goes through
 * here, so an expired lease never stops a finished bug from being closed.
 */
export class HeldLease {
  leaseId: string;
  private readonly queue: BugQueue;
  private readonly key: string;
  private readonly log: LeaseLog;
  private timer: NodeJS.Timeout | null = null;

  constructor(queue: BugQueue, taken: TakenBug, log: LeaseLog) {
    this.queue = queue;
    this.key = taken.item.idempotencyKey;
    this.leaseId = taken.leaseId;
    this.log = log;
  }

  start(everyMs = RENEW_MS): void {
    this.timer = setInterval(() => this.renew(), everyMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  renew(): void {
    try {
      this.queue.renew(this.leaseId);
    } catch (e) {
      this.regain(`renew: ${message(e)}`);
    }
  }

  /** Take the job back. True when we hold it again; false when it is done or someone else has it. */
  private regain(why: string): boolean | "done" {
    let got: ReturnType<BugQueue["retake"]>;
    try {
      got = this.queue.retake(this.key);
    } catch (e) {
      this.log("lost", { why, retake: message(e) });
      return false;
    }
    if (got === "done") return "done";
    if (!got) {
      this.log("lost", { why, holder: "another process" });
      return false;
    }
    this.leaseId = got.leaseId;
    this.log("retaken", { why });
    return true;
  }

  /**
   * Settle the job with the current lease; when the lease was lost, take it back
   * and settle once more. True when the job is settled (or was already done).
   */
  settle(op: (leaseId: string) => void): boolean {
    try {
      op(this.leaseId);
      return true;
    } catch (e) {
      const back = this.regain(`settle: ${message(e)}`);
      if (back === "done") return true;
      if (!back) return false;
      op(this.leaseId);
      return true;
    }
  }
}
