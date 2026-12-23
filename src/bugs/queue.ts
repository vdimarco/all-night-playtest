import { type LeasedWork, type WorkQueue, WorkQueueError, type WorkQueueItem, createWorkQueue } from "@future-agi/omega-core";
import { appendLog, readLog } from "../log/runLog.ts";
import type { Finding } from "../rules/types.ts";
import { type Example, strength } from "./examples.ts";
import { asHolder, holderIsGone, thisHolder } from "./holder.ts";
import { MAX_ROUNDS, REOPENS, jobKey, roundId, sameCommit, splitJobKey } from "./rounds.ts";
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
  /** The bug's round that holds this sighting: B001, or B001r2 after a reopen. */
  bug: string;
  key: string;
  isNew: boolean;
  /** A closed round was opened again as this one. */
  reopened?: boolean;
}

/** Whether a game version holds a commit (the commit or a descendant of it). */
export type Contains = (version: string, commit: string) => boolean;

export interface TakenBug {
  bug: string;
  leaseId: string;
  item: WorkQueueItem;
  payload: BugPayload;
}

/** Rule + place + style. The place is the situation, so one cause in many cities is one bug. Never the seed or the night number. */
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
  /** Whether a version holds a commit; without it only the same commit counts. */
  contains?: Contains;
}

/** The night's bugs: one job per bug key in an omega work queue on a file, and a line in the run log per sighting. */
export class BugQueue {
  private readonly queue: WorkQueue;
  private readonly logPath: string;
  private readonly workerId: string;
  private readonly contains: Contains;

  constructor(opts: BugQueueOptions) {
    const { filePath, leaseMs = DEFAULT_LEASE_MS, now } = opts;
    this.queue = createWorkQueue({ filePath, leaseVisibilityMs: leaseMs, ...(now ? { now } : {}) });
    this.logPath = opts.logPath;
    this.workerId = opts.workerId ?? `pid-${process.pid}`;
    this.contains = opts.contains ?? sameCommit;
  }

  /** Every bug job, oldest first. */
  jobs(): readonly WorkQueueItem[] {
    return this.queue.list({ kind: BUG_KIND });
  }

  /**
   * The bug's short number for a job key: the bug key's place among the keys in the
   * order they were first queued, with the round added from round 2 on (B001r2). The
   * queue file only grows, so the number never changes.
   */
  numberOf(job: string): string {
    const { key, round } = splitJobKey(job);
    const keys = [...new Set(this.jobs().map((j) => splitJobKey(j.idempotencyKey).key))];
    const at = keys.indexOf(key);
    if (at < 0) throw new Error(`no bug with key ${key}`);
    return roundId(bugNumber(at + 1), round);
  }

  /** The newest round of a bug key that has a job, 0 when none. */
  private lastRound(key: string): number {
    return Math.max(0, ...this.jobs().filter((j) => splitJobKey(j.idempotencyKey).key === key).map((j) => splitJobKey(j.idempotencyKey).round));
  }

  /**
   * The closed round to open again for this sighting: done as committed or already
   * fixed, with a closing commit the sighting's version holds, and rounds left.
   * Rejected, needs V and the rest are never reopened.
   */
  private toReopen(key: string, round: number, version: string): { outcome: string; commit: string } | null {
    if (round < 1 || round >= MAX_ROUNDS) return null;
    const live = this.queue.getLiveByIdempotencyKey(jobKey(key, round));
    if (live?.state !== "done") return null;
    const outcome = live.result?.outcome;
    const commit = live.result?.commit;
    if (typeof outcome !== "string" || !REOPENS.has(outcome) || typeof commit !== "string") return null;
    return this.contains(version, commit) ? { outcome, commit } : null;
  }

  /**
   * Queue a finding as a bug, or count it again when its key is known. Logs a "find"
   * line either way. A closed bug found again on a version that holds its closing
   * commit is opened again as a new round with this recording, and logged "reopened".
   */
  report(found: Found): Reported {
    const key = bugKey(found.finding, found.situation, found.style);
    const last = this.lastRound(key);
    const reopen = this.toReopen(key, last, found.gameCommit);
    const round = reopen ? last + 1 : Math.max(1, last);
    const job = jobKey(key, round);
    const payload = payloadOf(found) as unknown as Json;
    const { deduped } = this.queue.enqueue({ idempotencyKey: job, kind: BUG_KIND, payload, maxAttempts: MAX_ATTEMPTS });
    const bug = this.numberOf(job);
    const { rule, seconds: findingSeconds, detail } = found.finding;
    const data = { ...exampleOf(key, found), rule, findingSeconds, detail, version: found.gameCommit } as unknown as Record<string, unknown>;
    const result = reopen && !deduped ? "reopened" : deduped ? "again" : "new";
    appendLog(this.logPath, { step: "find", result, bug, data });
    if (reopen && !deduped) this.logReopen(key, bug, round, found.gameCommit, reopen);
    return { bug, key, isNew: !deduped && !reopen, ...(reopen && !deduped ? { reopened: true } : {}) };
  }

  /** The "reopened" line: times the key was found in all, the version, and the commit that had closed it. */
  private logReopen(key: string, bug: string, round: number, version: string, closed: { outcome: string; commit: string }): void {
    const count = readLog(this.logPath).entries.filter((e) => e.step === "find" && e.data?.key === key).length;
    const of = roundId(bug.replace(/r\d+$/, ""), round - 1);
    appendLog(this.logPath, { step: "bug", result: "reopened", bug, data: { of, round, key, count, version, commit: closed.commit, closedAs: closed.outcome } });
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
