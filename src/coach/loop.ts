import { setTimeout as sleep } from "node:timers/promises";
import { type LogInput, appendLog, readLog } from "../log/runLog.ts";
import { errorMessage } from "../night/errors.ts";
import type { CoachSettings } from "../night/settings.ts";
import type { NightInfo } from "../night/tally.ts";
import { type Style, styleByName } from "../players/settings.ts";
import type { CoachStyle } from "./answer.ts";
import type { Coach, CoachInput, CoachOutcome } from "./coach.ts";
import { COACH, coachRunsTonight, nightsWithoutNews, silentRules, styleRecords } from "./stats.ts";
import { saveCoachStyle } from "./store.ts";
import { UNAVAILABLE, failsInARow, retryAfter } from "../referee/retry.ts";

export interface CoachLoopOptions {
  settings: CoachSettings;
  coach: Coach;
  log: string;
  /** coach-styles.json in the run folder. */
  store: string;
  night: NightInfo;
  /** The settings' styles. */
  builtIns: readonly string[];
  /** Styles the Coach wrote before, from the store. */
  saved: readonly Style[];
  /** Where a new style goes: the Players. */
  addStyle: (style: Style) => void;
  /** No bug is open in the queue. */
  noBugsLeft: () => boolean;
  pollMs: number;
}

/**
 * Asks the Coach for a new style when the Players have gone a while with no new
 * bug, at most `perNight` times a night. It runs beside the Players: a Coach that
 * fails is logged, and one that is slow is left behind at the night's end.
 */
export class CoachLoop {
  private readonly o: CoachLoopOptions;
  private readonly styles: Style[];

  constructor(o: CoachLoopOptions) {
    this.o = o;
    this.styles = [...o.builtIns.map(styleByName), ...o.saved];
  }

  /** Start the loop beside the night's work; the function returned stops it and waits for it, never for a slow Coach. */
  start(until: number, stop: AbortSignal, playersDone: () => boolean): () => Promise<void> {
    const own = new AbortController();
    const running = this.run(until, AbortSignal.any([stop, own.signal]), playersDone);
    return async () => {
      own.abort();
      await running;
    };
  }

  async run(until: number, stop: AbortSignal, playersDone: () => boolean): Promise<void> {
    if (this.o.settings.coach === "off") return;
    while (!stop.aborted && Date.now() < until && !playersDone()) {
      await untilStopped(this.safeTurn(stop, until), stop);
      await sleep(this.o.pollMs, undefined, { signal: stop }).catch(() => {});
    }
  }

  /** True when it is time to ask the Coach. */
  due(): boolean {
    const entries = readLog(this.o.log).entries;
    const s = this.o.settings;
    if (Date.now() < this.retryAt) return false;
    return coachRunsTonight(entries, this.o.night) < s.perNight && nightsWithoutNews(entries) >= s.afterNights;
  }

  private async safeTurn(stop: AbortSignal, until: number): Promise<void> {
    try {
      if (this.due()) await this.turn(stop, until);
    } catch (err) {
      this.quietLog({ step: COACH, result: "error", data: { error: errorMessage(err) } });
    }
  }

  private input(harder: boolean): CoachInput {
    const records = styleRecords(readLog(this.o.log).entries, this.styles.map((s) => s.name), this.o.builtIns);
    const settingsOf = new Map(this.styles.map((s) => [s.name, s.settings]));
    return { styles: records.map((r) => ({ ...r, settings: settingsOf.get(r.name)! })), silent: silentRules(records), harder };
  }

  /** No Coach call before this time (ms): set after a call failed. */
  retryAt = 0;

  /**
   * One Coach run: ask, log each rejected answer, then keep the new style or the current ones.
   * A call that fails is logged as "unavailable", is not a run, and is tried again after a wait.
   */
  async turn(stop: AbortSignal, until = Infinity): Promise<CoachOutcome | null> {
    const harder = this.o.noBugsLeft();
    const input = this.input(harder);
    this.log("start", { harder, silent: input.silent, styles: input.styles.length });
    let out: CoachOutcome;
    try {
      out = await this.o.coach.write(input);
    } catch (err) {
      this.unavailable(errorMessage(err));
      return null;
    }
    if (stop.aborted || Date.now() >= until) return out; // the night is over: nothing more is written
    for (const r of out.rejected) this.log("rejected", { errors: r.errors, answer: r.answer });
    if (out.style) this.keep(out.style);
    else this.log("kept", { styles: this.styles.length });
    return out;
  }

  private unavailable(error: string): void {
    const inARow = failsInARow(readLog(this.o.log).entries, COACH, ["start"]) + 1;
    const wait = retryAfter(inARow);
    this.retryAt = Date.now() + wait.waitSeconds * 1000;
    this.quietLog({ step: COACH, result: UNAVAILABLE, data: { reason: "coach unavailable", error, inARow, ...wait } });
  }

  private keep(style: CoachStyle): void {
    saveCoachStyle(this.o.store, style);
    this.styles.push({ name: style.name, settings: style.settings });
    this.o.addStyle({ name: style.name, settings: { ...style.settings } });
    this.log("style", { name: style.name, reason: style.reason });
  }

  private log(result: string, data: Record<string, unknown>): void {
    appendLog(this.o.log, { step: COACH, result, data });
  }

  /** A log line about a failure must not fail in turn. */
  private quietLog(entry: LogInput): void {
    try {
      appendLog(this.o.log, entry);
    } catch {
      // the disk is the Players' problem; the Coach only stops
    }
  }
}

/** The work's result, or nothing once `stop` fires; the work is left to finish with its errors caught. */
export function untilStopped<T>(work: Promise<T>, stop: AbortSignal): Promise<T | undefined> {
  work.catch(() => {});
  if (stop.aborted) return Promise.resolve(undefined);
  return new Promise((resolve, reject) => {
    const onStop = () => resolve(undefined);
    stop.addEventListener("abort", onStop, { once: true });
    work.then(resolve, reject).finally(() => stop.removeEventListener("abort", onStop));
  });
}
