import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeFileDurable } from "../night/files.ts";
import { STYLE_NAMES } from "../players/settings.ts";
import { type CoachStyle, checkCoachAnswer } from "./answer.ts";

/** The Coach's styles, kept in the run folder so that a restart plays them again. */
export const coachStylesFile = (runDir: string): string => join(runDir, "coach-styles.json");

export interface StoredStyles {
  styles: CoachStyle[];
  /** Entries of the file that no longer match the schema; they are not played. */
  skipped: string[];
}

/** Each saved style is checked again as if the Coach had just written it. */
export function loadCoachStyles(file: string): StoredStyles {
  if (!existsSync(file)) return { styles: [], skipped: [] };
  const list = (JSON.parse(readFileSync(file, "utf8")) as { styles?: unknown }).styles;
  const out: StoredStyles = { styles: [], skipped: [] };
  for (const entry of Array.isArray(list) ? list : []) {
    const checked = checkCoachAnswer(JSON.stringify(entry), new Set([...STYLE_NAMES, ...out.styles.map((s) => s.name)]));
    if (checked.style) out.styles.push(checked.style);
    else out.skipped.push(checked.errors.join("; "));
  }
  return out;
}

export function saveCoachStyle(file: string, style: CoachStyle): void {
  const styles = [...loadCoachStyles(file).styles.filter((s) => s.name !== style.name), style];
  writeFileDurable(file, `${JSON.stringify({ styles }, null, 2)}\n`);
}
