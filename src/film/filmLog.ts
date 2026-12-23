import { existsSync } from "node:fs";
import { type LogEntry, appendLog, readLog } from "../log/runLog.ts";
import type { FilmFacts } from "./captions.ts";

/** Every film line in the run log has this step name. */
export const FILM_STEP = "film";

export type FilmResultWord = "measured" | "made" | "not-made" | "failed" | "skipped" | "joined" | "cleaned" | "started";

export interface MadeClip {
  name: string;
  clip: string;
  title: string;
}

const isBug = (name: string): boolean => /^B\d{3,6}$/.test(name);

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

/** The clips the log says were made and are still on disk: the last one of each name, at most `max`, oldest first. */
export function madeClips(log: string, max = 10): MadeClip[] {
  const byName = new Map<string, MadeClip>();
  for (const e of filmLines(log, "made")) {
    const { name, clip, title } = e.data as Record<string, unknown>;
    if (typeof clip !== "string" || typeof title !== "string") continue;
    byName.delete(name as string); // a remade clip moves to its new place in the order
    byName.set(name as string, { name: name as string, clip, title });
  }
  return [...byName.values()].filter((c) => existsSync(c.clip) && existsSync(c.title)).slice(-max);
}
