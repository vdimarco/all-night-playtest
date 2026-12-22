import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { BugQueue } from "../bugs/queue.ts";
import { type LogEntry, appendLog } from "../log/runLog.ts";
import { scan } from "../scan/scan.ts";
import type { ScanResult, ScanTask } from "../scan/types.ts";
import { type Style, styleByName } from "../players/settings.ts";
import { errorMessage, isFatal } from "./errors.ts";
import type { RunFiles } from "./files.ts";
import type { PlayerSettings } from "./settings.ts";
import { styleTask } from "./styleNights.ts";

const PLAY = "play";

/** Night number `index` of the endless list: every style of a night, every night of a seed, then the next seed. */
export function taskAt(p: PlayerSettings, index: number): ScanTask {
  const perSeed = p.nights.length * p.styles.length;
  const inSeed = index % perSeed;
  return {
    seed: p.firstSeed + Math.floor(index / perSeed),
    night: p.nights[Math.floor(inSeed / p.styles.length)]!,
    style: p.styles[inSeed % p.styles.length]!,
  };
}

/** Where the Players stopped: after the last batch the log records. A restart goes on from there. */
export function playedSoFar(entries: readonly LogEntry[]): number {
  for (let k = entries.length - 1; k >= 0; k--) {
    const e = entries[k]!;
    if (e.step === PLAY && (e.result === "batch" || e.result === "error") && typeof e.data?.next === "number") return e.data.next;
  }
  return 0;
}

/** Nights per style, for the log's `perStyle`: what the Coach and the report read. */
export function perStyle(tasks: readonly ScanTask[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of tasks) out[t.style] = (out[t.style] ?? 0) + 1;
  return out;
}

export interface PlayersOptions {
  settings: PlayerSettings;
  files: RunFiles;
  gameDir: string;
  queue: BugQueue;
  /** Nights already played, from the log. */
  start: number;
  /** Styles the Coach wrote, played along with the settings' styles. */
  extraStyles?: readonly Style[];
  /** Nights each style has played, from the log (nightsByStyle). */
  byStyle?: ReadonlyMap<string, number>;
}

/** Plays nights in worker threads and puts every finding in the queue. Always plays the game folder's current tip. */
export class Players {
  played: number;
  /** True once the Players stopped for good: maxNights played, or the night is over. */
  done = false;
  /** Wait after a batch failed, so an error does not spin. */
  errorWaitMs = 5_000;
  private readonly o: PlayersOptions;
  private readonly styles: Style[];
  private readonly byStyle: Map<string, number>;

  constructor(o: PlayersOptions) {
    this.o = o;
    this.played = o.start;
    this.styles = [...o.settings.styles.map(styleByName), ...(o.extraStyles ?? [])];
    this.byStyle = new Map(o.byStyle ?? []);
  }

  /** Play a new style from the next batch on; false when one of that name is already played. */
  addStyle(style: Style): boolean {
    if (this.styles.some((s) => s.name === style.name)) return false;
    this.styles.push(style);
    return true;
  }

  /** The styles take turns; each style's nights go on from where that style stopped. */
  private batch(): ScanTask[] {
    const p = this.o.settings;
    const end = p.maxNights === null ? this.played + p.batch : Math.min(this.played + p.batch, p.maxNights);
    return Array.from({ length: Math.max(0, end - this.played) }, (_, k) => {
      const style = this.styles[(this.played + k) % this.styles.length]!;
      const n = this.byStyle.get(style.name) ?? 0;
      this.byStyle.set(style.name, n + 1);
      return styleTask(p, style, n);
    });
  }

  private save(r: ScanResult, commit: string): number {
    if (!r.recording || !r.findings.length) return 0;
    const dir = join(this.o.files.recordings, commit);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `s${r.task.seed}-n${r.task.night}-${r.task.style}.json`);
    writeFileSync(file, `${JSON.stringify(r.recording)}\n`);
    r.findings.forEach((finding, k) => {
      const situation = r.situations[k]!;
      const { seed, night, style } = r.task;
      this.o.queue.report({ recording: file, finding, situation, gameCommit: r.recording!.gameCommit, seed, night, style, steps: r.recording!.steps });
    });
    return r.findings.length;
  }

  /** One batch: play, queue the findings, log where to go on from. */
  private async playBatchReal(tasks: ScanTask[]): Promise<void> {
    const s = this.o.settings;
    const summary = await scan({ checkout: this.o.gameDir, seeds: [], nights: [], styles: [], tasks, workers: s.workers });
    let findings = 0;
    let commit = "unknown";
    for (const r of summary.results) {
      commit = r.recording?.gameCommit ?? commit;
      findings += this.save(r, commit);
    }
    this.played += tasks.length;
    const data = { from: this.played - tasks.length, next: this.played, nights: tasks.length, perStyle: perStyle(tasks), findings, seconds: Math.round(summary.wallSeconds * 10) / 10 };
    appendLog(this.o.files.log, { step: PLAY, result: "batch", data });
  }

  /**
   * Play batches until the hours are over (or maxNights, when it is set). A batch
   * that fails is logged with its message and skipped; the Players go on.
   */
  async run(until: number, stop: AbortSignal): Promise<void> {
    while (!stop.aborted && Date.now() < until) {
      const tasks = this.batch();
      if (!tasks.length) break;
      if (!(await this.safeBatch(tasks))) await sleep(this.errorWaitMs, undefined, { signal: stop }).catch(() => {});
      await sleep(0); // let the bug loop's timers run between batches
    }
    this.done = true;
    appendLog(this.o.files.log, { step: PLAY, result: "stopped", data: { nights: this.played } });
  }

  /** False when the batch failed; it is skipped so a restart does not play it again. */
  private async safeBatch(tasks: ScanTask[]): Promise<boolean> {
    try {
      await this.playBatch(tasks);
      return true;
    } catch (err) {
      if (isFatal(err)) throw err;
      this.played += tasks.length;
      appendLog(this.o.files.log, { step: PLAY, result: "error", data: { from: this.played - tasks.length, next: this.played, perStyle: perStyle(tasks), error: errorMessage(err) } });
      return false;
    }
  }

  /** Plays one batch; tests replace it to make a batch fail. */
  playBatchFn = (tasks: ScanTask[]): Promise<void> => this.playBatchReal(tasks);

  private playBatch(tasks: ScanTask[]): Promise<void> {
    return this.playBatchFn(tasks);
  }
}
