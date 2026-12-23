import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { LogEntry } from "../log/runLog.ts";
import { runFiles } from "../night/files.ts";
import { rebuilt } from "../safety/fresh.ts";
import { BUG_RE } from "../safety/programs.ts";
import { byCodeUnit } from "../util/order.ts";
import { FILM_STEP, madeClips } from "./filmLog.ts";

/** Bugs whose film was asked for: their folder holds a film-plan.json. Names rebuilt, in code-unit order. */
export function plannedFilms(runDir: string): string[] {
  const bugs = runFiles(runDir).bugs;
  if (!existsSync(bugs)) return [];
  const out: string[] = [];
  for (const name of readdirSync(bugs)) {
    const bug = rebuilt(name, BUG_RE);
    if (bug !== null && existsSync(join(bugs, bug, "film-plan.json"))) out.push(bug);
  }
  return out.sort(byCodeUnit);
}

/** Bugs with a film plan whose clip the run log does not list as made (all of them with `again`). */
export function bugsToFilm(runDir: string, again: boolean): string[] {
  const made = new Set(madeClips(runFiles(runDir).log, Infinity).map((c) => c.name));
  return plannedFilms(runDir).filter((b) => again || !made.has(b));
}

/** Most times a night starts the film of one bug; a film that keeps failing is left to `npm run film`. */
export const MAX_FILM_STARTS = 3;

/**
 * Films asked for but not made, to make again after a restart: no clip, no
 * "not-made" verdict (the hashes differed, which would happen again), and fewer
 * than MAX_FILM_STARTS starts so far.
 */
export function filmsToRedo(runDir: string, entries: readonly LogEntry[]): string[] {
  const starts = new Map<string, number>();
  const settled = new Set<string>();
  for (const e of entries) {
    if (e.step !== FILM_STEP || !e.bug) continue;
    if (e.result === "started") starts.set(e.bug, (starts.get(e.bug) ?? 0) + 1);
    if (e.result === "not-made") settled.add(e.bug);
  }
  return bugsToFilm(runDir, false).filter((b) => !settled.has(b) && (starts.get(b) ?? 0) < MAX_FILM_STARTS);
}
