import { existsSync, readFileSync } from "node:fs";
import { projectPath } from "../safety/paths.ts";

/** "browser": a real night films each fixed bug beside the bug loop; "off": only the film plan is written. */
export type FilmCrewName = "browser" | "off";

/** The "film" part of night.settings.json; every field may be left out. */
export interface FilmSettings {
  crew: FilmCrewName;
  /** Time limit of one bug's film, minutes. */
  minutesPerBug: number;
  /** The page's fixed picture quality, ?q= (0, 1 or 2). */
  quality: number;
}

export const DEFAULT_FILM: FilmSettings = { crew: "browser", minutesPerBug: 10, quality: 2 };

function number(o: Record<string, unknown>, key: "minutesPerBug" | "quality", min: number, max: number): number {
  const v = o[key] ?? DEFAULT_FILM[key];
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) throw new Error(`film.${key} must be a number from ${min} to ${max}`);
  return v;
}

export function parseFilmSettings(v: unknown): FilmSettings {
  if (v === undefined) return { ...DEFAULT_FILM };
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("film must be an object");
  const o = v as Record<string, unknown>;
  const quality = number(o, "quality", 0, 2);
  if (!Number.isInteger(quality)) throw new Error("film.quality must be 0, 1 or 2");
  return { crew: crewOf(o.crew), minutesPerBug: number(o, "minutesPerBug", 0.1, 240), quality };
}

function crewOf(v: unknown): FilmCrewName {
  if (v === undefined || v === "browser") return "browser";
  if (v === "off") return "off";
  throw new Error('film.crew must be "browser" or "off"');
}

/** The film settings of a night settings file; defaults when the file or the part is missing. */
export function loadFilmSettings(file: string): FilmSettings {
  const path = projectPath(file, "settings file");
  if (!existsSync(path)) return { ...DEFAULT_FILM };
  return parseFilmSettings((JSON.parse(readFileSync(path, "utf8")) as { film?: unknown }).film);
}
