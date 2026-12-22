import { type LeasedWork, type WorkQueue, WorkQueueError, type WorkQueueItem, createWorkQueue } from "@future-agi/omega-core";
import { appendLog } from "../log/runLog.ts";
import type { Finding } from "../rules/types.ts";
import { type Example, strength } from "./examples.ts";
import { asHolder, holderIsGone, thisHolder } from "./holder.ts";
import { type Situation, situationText } from "./situation.ts";

export const BUG_KIND = "bug";
/** How long a lease lasts without renewal. A dead holder on this host is taken over at once, not after this. */
export const DEFAULT_LEASE_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;

type Json = WorkQueueItem["payload"];

/** One finding as found by a player, before it is a bug. */
export interface Found {
  recording: string;
  finding: Finding;
  situation: Situation;
  gameCommit: string;
  seed: number;
  night: number;
  style: string;
  /** Steps in the recording. */
  steps: number;
}

/** What a job carries: the first example. The best example so far is in the run log. */
export interface BugPayload {
  recording: string;
  finding: Finding;
  gameCommit: string;
  seed: number;
  night: number;
  style: string;
  situation: Situation;
}

export interface Reported {
  bug: string;
  key: string;
  isNew: boolean;
}

export interface TakenBug {
  bug: string;
  leaseId: string;
  item: WorkQueueItem;
  payload: BugPayload;
}

/** Rule + place + style. The place is the situation, so one cause in many cities is one bug. */
export const bugKey = (f: Finding, s: Situation, style: string): string => `${f.rule}:${situationText(s)}:${style}`;

export const bugNumber = (n: number): string => `B${String(n).padStart(3, "0")}`;

function payloadOf(found: Found): BugPayload {
  const { recording, finding, gameCommit, seed, night, style, situation } = found;
  return { recording, finding, gameCommit, seed, night, style, situation };
}

function exampleOf(key: string, found: Found): Example {
  const { recording, seed, night, style, steps, finding } = found;
  return { key, recording, seed, night, style, steps, strength: strength(finding), time: finding.time, x: finding.position.x, z: finding.position.z };
}

export interface BugQueueOptions {
  filePath: string;
  logPath: string;
  leaseMs?: number;
  workerId?: string;
  now?: () => number;
}

/** The night's bugs: one job per bug key in an omega work queue on a file, and a line in the run log per sighting. */
export class BugQueue {
  private readonly queue: WorkQueue;
  private readonly logPath: string;
  private readonly workerId: string;

  constructor(opts: BugQueueOptions) {
    const { filePath, leaseMs = DEFAULT_LEASE_MS, now } = opts;
    this.queue = createWorkQueue({ filePath, leaseVisibilityMs: leaseMs, ...(now ? { now } : {}) });
    this.logPath = opts.logPath;
    this.workerId = opts.workerId ?? `pid-${process.pid}`;
  }

  /** Every bug job, oldest first. */
  jobs(): readonly WorkQueueItem[] {
    return this.queue.list({ kind: BUG_KIND });
  }

  /**
   * The bug's short number: its key's place among the keys in the order they
   * were first queued. The log only grows, so the number never changes.
   */
  numberOf(key: string): string {
    const keys = [...new Set(this.jobs().map((j) => j.idempotencyKey))];
    const at = keys.indexOf(key);
    if (at < 0) throw new Error(`no bug with key ${key}`);
    return bugNumber(at + 1);
  }

  /** Queue a finding as a bug, or count it again when its key is known. Logs a "find" line either way. */
  report(found: Found): Reported {
    const key = bugKey(found.finding, found.situation, found.style);
    const payload = payloadOf(found) as unknown as Json;
    const { deduped } = this.queue.enqueue({ idempotencyKey: key, kind: BUG_KIND, payload, maxAttempts: MAX_ATTEMPTS });
    const bug = this.numberOf(key);
    const { rule, seconds: findingSeconds, detail } = found.finding;
    const data = { ...exampleOf(key, found), rule, findingSeconds, detail } as unknown as Record<string, unknown>;
    appendLog(this.logPath, { step: "find", result: deduped ? "again" : "new", bug, data });
    return { bug, key, isNew: !deduped };
  }

  /** Give back leases whose holder process on this host is gone, so they can be taken now. */
  reclaim(): string[] {
    const freed: string[] = [];
    for (const item of this.queue.list({ kind: BUG_KIND, state: "leased" })) {
      const holder = asHolder(item.leaseFence);
      if (!holder || !item.leaseId || !holderIsGone(holder)) continue;
      if (!this.releaseDead(item.leaseId, holder.pid)) continue;
      const bug = this.numberOf(item.idempotencyKey);
      appendLog(this.logPath, { step: "takeover", result: "freed", bug, data: { deadPid: holder.pid } });
      freed.push(bug);
    }
    return freed;
  }

  /** False when another process freed or settled it first. */
  private releaseDead(leaseId: string, pid: number): boolean {
    try {
      this.queue.fail(leaseId, `holder pid ${pid} is gone`);
      return true;
    } catch (err) {
      if (err instanceof WorkQueueError) return false;
      throw err;
    }
  }

  /** Take the next bug to work on (or the one with this key), after freeing jobs held by dead processes. */
  take(key?: string): TakenBug | undefined {
    this.reclaim();
    const scope = key === undefined ? {} : { idempotencyKey: key };
    const got: LeasedWork | undefined = this.queue.lease(this.workerId, { kind: BUG_KIND, ...scope, fenceFor: () => ({ ...thisHolder() }) });
    if (!got) return undefined;
    return { bug: this.numberOf(got.item.idempotencyKey), leaseId: got.leaseId, item: got.item, payload: got.item.payload as unknown as BugPayload };
  }

  /**
   * Take the bug's job back after its lease was lost, if the bug is still ours:
   * nobody else alive holds it. "done" when the job is already completed. A job
   * that is no longer live (retries used up while we held it) is queued again
   * under its key, so the bug keeps its number and can still be completed.
   */
  retake(key: string): TakenBug | "done" | undefined {
    this.queue.expireLeases();
    const live = this.queue.getLiveByIdempotencyKey(key);
    if (live?.state === "done") return "done";
    if (live?.state === "leased" && live.leaseId) {
      const h = asHolder(live.leaseFence);
      if (h && h.pid !== process.pid && !holderIsGone(h)) return undefined;
      this.queue.defer(live.leaseId, "taken back by its holder");
    }
    if (!live) {
      const last = this.jobs().filter((j) => j.idempotencyKey === key).at(-1);
      if (!last) return undefined;
      this.queue.enqueue({ idempotencyKey: key, kind: BUG_KIND, payload: last.payload, maxAttempts: MAX_ATTEMPTS });
    }
    return this.take(key);
  }

  /** The live job's state for a key: queued, leased or done; undefined when none is live. */
  stateOf(key: string): string | undefined {
    return this.queue.getLiveByIdempotencyKey(key)?.state;
  }

  renew(leaseId: string): void {
    this.queue.renewLease(leaseId);
  }

  complete(leaseId: string, result?: Record<string, unknown>): void {
    this.queue.complete(leaseId, result ? { result: result as Json } : {});
  }

  fail(leaseId: string, error: string, retryable = true, retryInMs = 0): void {
    this.queue.fail(leaseId, error, { retryable, ...(retryInMs > 0 ? { retryInMs } : {}) });
  }

  /** Put the job back without using up one of its attempts; it can be taken again after `retryInMs`. */
  defer(leaseId: string, reason: string, retryInMs = 0): void {
    this.queue.defer(leaseId, reason, retryInMs > 0 ? { retryInMs } : {});
  }

  close(): void {
    this.queue.close?.();
  }
}
