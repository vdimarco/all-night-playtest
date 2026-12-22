import type { LoadedGame } from "../game/loader.ts";
import { styleByName } from "../players/settings.ts";
import type { Finding } from "../rules/types.ts";
import { type PlayResult, playNight } from "./night.ts";

/** "inside-building:person" matches that rule for a "person"; "jump" matches any jump; undefined matches anything. */
export function matches(want: string | undefined, findings: readonly Finding[]): boolean {
  if (!want) return true;
  const [rule, who] = want.split(":");
  return findings.some((f) => f.rule === rule && (!who || f.who.startsWith(who)));
}

export interface Search {
  seed: number;
  night: number;
  style: string;
  job?: number;
  /** First variant of the player's random numbers to try. */
  variant: number;
  tries: number;
  want?: string;
}

/** Play variants in order until one has a matching finding. */
export function searchVariants(game: LoadedGame, s: Search): { result: PlayResult; variant: number } | null {
  for (let variant = s.variant; variant < s.variant + s.tries; variant++) {
    const opts = { seed: s.seed, night: s.night, style: styleByName(s.style), variant, ...(s.job === undefined ? {} : { jobIndex: s.job }) };
    const result = playNight(game, opts);
    if (matches(s.want, result.findings)) return { result, variant };
  }
  return null;
}
