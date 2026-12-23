import { readFileSync } from "node:fs";
import { thingsOf } from "../bugs/situation.ts";
import type { LoadedGame } from "../game/loader.ts";
import type { LogEntry } from "../log/runLog.ts";
import { type Recording, parseRecording } from "../record/recording.ts";
import type { Finding } from "../rules/types.ts";
import { replay } from "../run/night.ts";
import { projectPath } from "../safety/paths.ts";
import type { FilmSource } from "./captions.ts";
import { paddedRecording, pickFinding } from "./measure.ts";

/** A clearer example is only filmed when its finding comes this early in the night, s. */
export const EXAMPLE_LATEST_SECONDS = 60;
/** Most log examples replayed when looking for a clearer one. */
export const MAX_EXAMPLES_TRIED = 3;

/** A "find" line of the bug's key: its recording and what the finding measured there. */
export interface ExampleLine {
  recording: string;
  seconds: number;
  time: number;
}

/** A "find" line of `key` as an example; null for any other line or one with missing facts. */
function exampleLine(e: LogEntry, key: string): ExampleLine | null {
  if (e.step !== "find" || e.data?.key !== key) return null;
  const { recording, findingSeconds, time } = e.data;
  if (typeof recording !== "string" || typeof findingSeconds !== "number" || typeof time !== "number") return null;
  return { recording, seconds: findingSeconds, time };
}

/**
 * Examples of the same key in the log that may show the bug more clearly than the
 * fix's own recording: a longer finding than `seconds`, not later than 60 s into
 * the night. Longest first, each recording once, at most MAX_EXAMPLES_TRIED.
 */
export function clearerExamples(entries: readonly LogEntry[], key: string, seconds: number): ExampleLine[] {
  const byFile = new Map<string, ExampleLine>();
  for (const e of entries) {
    const ex = exampleLine(e, key);
    if (ex && ex.time <= EXAMPLE_LATEST_SECONDS && ex.seconds > seconds && !byFile.has(ex.recording)) byFile.set(ex.recording, ex);
  }
  return [...byFile.values()].sort((a, b) => b.seconds - a.seconds || a.time - b.time).slice(0, MAX_EXAMPLES_TRIED);
}

/** What a clip films: the recording, the finding that is the bug on the old version, and where it came from. */
export interface FilmChoice {
  recording: Recording;
  want: Finding | null;
  source: FilmSource;
  /** The example's recording file, when one was chosen. */
  file?: string;
}

/** The first finding of the same rule and kind of thing as `like`. */
const findingLike = (findings: readonly Finding[], like: Finding): Finding | undefined =>
  findings.find((f) => f.rule === like.rule && thingsOf(f.who) === thingsOf(like.who));

function readExample(file: string): Recording | null {
  try {
    return parseRecording(readFileSync(projectPath(file, "example recording"), "utf8"));
  } catch {
    return null; // gone, or an older format that no longer replays
  }
}

/** The example when it shows the bug for longer than `floor` s on the old version, early, and the same presses give no finding of that rule on the new one. */
function tryExample(ex: ExampleLine, like: Finding, floor: number, before: LoadedGame, after: LoadedGame): FilmChoice | null {
  const rec = readExample(ex.recording);
  if (!rec) return null;
  const padded = paddedRecording(rec);
  const old = findingLike(replay(padded, before).findings, like);
  if (!old || old.seconds <= floor || old.time > EXAMPLE_LATEST_SECONDS) return null;
  if (replay(padded, after).findings.some((f) => f.rule === like.rule)) return null;
  return { recording: rec, want: old, source: "example", file: projectPath(ex.recording, "example recording") };
}

/**
 * The presses to film. The fix's own shrunk recording may show the bug only
 * briefly; a clearer example of the same key from the log is filmed instead when
 * the old version shows it for longer, not later than 60 s in, and the new version
 * gives no finding of that rule with the same presses.
 */
export function chooseSource(own: Recording, want: Finding | null, examples: readonly ExampleLine[], before: LoadedGame, after: LoadedGame): FilmChoice {
  const shrunk: FilmChoice = { recording: own, want, source: "shrunk" };
  if (!want || !examples.length) return shrunk;
  const ownOld = pickFinding(replay(paddedRecording(own), before).findings, want);
  const floor = ownOld?.seconds ?? want.seconds;
  for (const ex of examples) {
    const chosen = tryExample(ex, want, floor, before, after);
    if (chosen) return chosen;
  }
  return shrunk;
}
