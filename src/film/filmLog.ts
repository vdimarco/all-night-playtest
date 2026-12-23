import { existsSync } from "node:fs";
import { type LogEntry, appendLog, readLog } from "../log/runLog.ts";
import { NAME_RE, rebuilt } from "../safety/fresh.ts";
import { projectPath } from "../safety/paths.ts";
import { type FilmFacts, isBug } from "./captions.ts";

/** Every film line in the run log has this step name. */
export const FILM_STEP = "film";

export type FilmResultWord = "measured" | "made" | "not-made" | "failed" | "skipped" | "joined" | "cleaned" | "started";

export interface MadeClip {
  name: string;
  clip: string;
  title: string;
}

export function logFilm(log: string, name: string, result: FilmResultWord, data: Record<string, unknown>): void {
  appendLog(log, { step: FILM_STEP, result, ...(isBug(name) ? { bug: name } : {}), data: { name, ...data } });
}

const filmLines = (log: string, result: FilmResultWord): LogEntry[] =>
  readLog(log).entries.filter((e) => e.step === FILM_STEP && e.result === result && typeof e.data?.name === "string");

/** The facts last measured for this clip, read back from the run log: captions use only these. */
export function factsFromLog(log: string, name: string): FilmFacts {
  const line = filmLines(log, "measured").filter((e) => e.data!.name === name).at(-1);
  const f = line?.data as unknown as FilmFacts | undefined;
  if (!f || typeof f.seed !== "number" || typeof f.night !== "number" || !f.before || !f.after) throw new Error(`the run log has no film measurement for ${name}`);
  return f;
}

/** A file the log names, checked to be in the project and on disk; null when not. */
function loggedFile(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    const p = projectPath(v, "clip");
    return existsSync(p) ? p : null;
  } catch {
    return null;
  }
}

/** A "made" line as a clip: its name rebuilt, its files checked; null when any is not usable. */
function clipOf(e: LogEntry): MadeClip | null {
  const { name, clip, title } = e.data as Record<string, unknown>;
  const n = rebuilt(name, NAME_RE);
  const c = loggedFile(clip);
  const t = loggedFile(title);
  return n !== null && c !== null && t !== null ? { name: n, clip: c, title: t } : null;
}

/** The clips the log says were made and are still on disk: the last one of each name, at most `max`, oldest first. */
export function madeClips(log: string, max = 10): MadeClip[] {
  const byName = new Map<string, MadeClip>();
  for (const e of filmLines(log, "made")) {
    const c = clipOf(e);
    if (!c) continue;
    byName.delete(c.name); // a remade clip moves to its new place in the order
    byName.set(c.name, c);
  }
  return [...byName.values()].slice(-max);
}
