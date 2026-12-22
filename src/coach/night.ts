import type { ModelProvider } from "@future-agi/omega-core";
import type { BugQueue } from "../bugs/queue.ts";
import { appendLog, readLog } from "../log/runLog.ts";
import type { RunFiles } from "../night/files.ts";
import type { NightSettings } from "../night/settings.ts";
import { nightsByStyle } from "../night/styleNights.ts";
import type { NightInfo } from "../night/tally.ts";
import type { Style } from "../players/settings.ts";
import { agentCoach } from "./coach.ts";
import { CoachLoop } from "./loop.ts";
import { COACH } from "./stats.ts";
import { coachStylesFile, loadCoachStyles } from "./store.ts";

/** The Coach's saved styles and each style's nights so far: what the Players need to go on after a restart. */
export function savedStyles(settings: NightSettings, files: RunFiles): { extraStyles: Style[]; byStyle: Map<string, number> } {
  const stored = loadCoachStyles(coachStylesFile(files.dir));
  for (const why of stored.skipped) appendLog(files.log, { step: COACH, result: "skipped", data: { error: why } });
  return {
    extraStyles: stored.styles.map((s) => ({ name: s.name, settings: s.settings })),
    byStyle: nightsByStyle(readLog(files.log).entries, settings.players.styles),
  };
}

export interface CoachParts {
  settings: NightSettings;
  files: RunFiles;
  night: NightInfo;
  provider: ModelProvider;
  queue: BugQueue;
  players: { addStyle(style: Style): boolean };
  saved: readonly Style[];
}

/** The night's Coach loop, on the same provider as the Referee. */
export function coachFor(o: CoachParts): CoachLoop {
  return new CoachLoop({
    settings: o.settings.coach,
    coach: agentCoach(o.provider),
    log: o.files.log,
    store: coachStylesFile(o.files.dir),
    night: o.night,
    builtIns: o.settings.players.styles,
    saved: o.saved,
    addStyle: (s) => o.players.addStyle(s),
    noBugsLeft: () => !o.queue.jobs().some((j) => j.state === "queued" || j.state === "leased"),
    pollMs: o.settings.bugPollSeconds * 1000,
  });
}
