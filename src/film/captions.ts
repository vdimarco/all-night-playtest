import type { RuleName } from "../rules/types.ts";

/** What one version did in the clip, as measured by the headless replay. */
export interface SideFact {
  commit: string;
  /** The bug's finding on this version, or null when the rule was not broken. */
  finding: { step: number; time: number; seconds: number } | null;
}

/** The measured facts of one clip, exactly as written to the run log. */
export interface FilmFacts {
  /** "B001", or a recording's name for a clip that is not a bug. */
  name: string;
  seed: number;
  night: number;
  style: string;
  rule: RuleName;
  who: string;
  before: SideFact;
  after: SideFact;
  slowFactor: number;
}

export interface Captions {
  heading: string;
  left: { label: string; fact: string };
  right: { label: string; fact: string };
  slow: string;
  title: string[];
}

/** "person" -> "The person", "police 3" -> "Police car 3". */
export function whoWords(who: string): string {
  const m = /^(parked|police|traffic) (\d+)$/.exec(who);
  if (m) return `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} car ${m[2]}`;
  if (who === "player car") return "The player's car";
  return `The ${who}`;
}

const RULE_WORDS: Record<RuleName, { did: string; title: string }> = {
  "inside-building": { did: "was inside a building", title: "got inside a building" },
  jump: { did: "jumped further than its speed allows", title: "jumped across the map" },
  overlap: { did: "overlapped another car", title: "went into another car" },
  stuck: { did: "was stuck", title: "got stuck" },
  "endless-night": { did: "kept the night from ending", title: "kept the night from ending" },
  "not-a-number": { did: "got a broken number", title: "got a broken number" },
};

const secs = (n: number): string => `${n.toFixed(2)} s`;

/** Game time as "4 min 38 s". */
export function clock(seconds: number): string {
  const whole = Math.floor(seconds);
  const m = Math.floor(whole / 60);
  return m > 0 ? `${m} min ${whole % 60} s` : `${whole} s`;
}

/** The measured fact for one side, in plain words. */
export function factText(rule: RuleName, who: string, side: SideFact): string {
  if (!side.finding) return "No finding: the world rules saw nothing wrong";
  return `${whoWords(who)} ${RULE_WORDS[rule].did} for ${secs(side.finding.seconds)}, ${clock(side.finding.time)} into the night`;
}

const label = (word: string, commit: string): string => `${word} (${commit.slice(0, 7)})`;
const isBug = (name: string): boolean => /^B\d{3,6}$/.test(name);

/** Every caption of one clip; all numbers come from the facts in the run log. */
export function captions(f: FilmFacts): Captions {
  const what = isBug(f.name) ? `Bug ${f.name}` : `Recording ${f.name}`;
  return {
    heading: `${what} · seed ${f.seed} · night ${f.night}`,
    left: { label: label("Before", f.before.commit), fact: factText(f.rule, f.who, f.before) },
    right: { label: label("After", f.after.commit), fact: factText(f.rule, f.who, f.after) },
    slow: `Slowed down ${f.slowFactor} times`,
    title: [
      what,
      `${whoWords(f.who)} ${RULE_WORDS[f.rule].title}`,
      `Seed ${f.seed} · night ${f.night} · ${f.style} player`,
      `Before ${f.before.commit.slice(0, 7)} · after ${f.after.commit.slice(0, 7)}`,
    ],
  };
}
