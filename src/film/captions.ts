import { bugLabel } from "../bugs/rounds.ts";
import type { RuleName } from "../rules/types.ts";
import { BUG_RE } from "../safety/programs.ts";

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
  /** What the Fixer said it changed, from its last finished run in the log; bugs only. */
  fixer?: string;
  /** Which presses were filmed: the fix's own shrunk recording, or a clearer example from the log. */
  source?: FilmSource;
}

export type FilmSource = "shrunk" | "example";

export interface Captions {
  heading: string;
  left: { label: string; fact: string };
  right: { label: string; fact: string };
  slow: string;
  title: string[];
}

/** "person" -> "The person", "police 3" -> "Police car 3". */
export function whoWords(who: string): string {
  const [kind, number, ...rest] = who.split(" ");
  const isNumber = number !== undefined && number !== "" && [...number].every((c) => c >= "0" && c <= "9");
  if (CAR_KINDS.has(kind!) && isNumber && rest.length === 0) return `${kind![0]!.toUpperCase()}${kind!.slice(1)} car ${number}`;
  if (who === "player car") return "The player's car";
  return `The ${who}`;
}

const CAR_KINDS = new Set(["parked", "police", "traffic"]);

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
  if (!side.finding) return "Same presses, no bug";
  return `${whoWords(who)} ${RULE_WORDS[rule].did} for ${secs(side.finding.seconds)}, ${clock(side.finding.time)} into the night`;
}

const label = (word: string, commit: string): string => `${word} (${commit.slice(0, 7)})`;
/** A bug, or a later round of one: B001, B001r2. */
export const isBug = (name: string): boolean => BUG_RE.test(name);

/** Longest Fixer line on the title card, characters. */
export const FIXER_LINE_MAX = 70;

/**
 * The Fixer's own words as one short line: only printable characters, spaces
 * collapsed, cut at a word end with an ellipsis when too long.
 */
export function fixerLine(text: string, max = FIXER_LINE_MAX): string {
  const printable = [...text].map((c) => (c < " " || c === "\u007f" ? " " : c)).join("");
  const words = printable.split(" ").filter((w) => w !== "");
  if (words.join(" ").length <= max) return words.join(" ");
  let out = "";
  for (const w of words) {
    const next = out ? `${out} ${w}` : w;
    if (next.length > max - 1) return `${out || w.slice(0, max - 1)}…`;
    out = next;
  }
  return out;
}

/** The title card: the bug, what went wrong in plain words, and for a bug what the Fixer changed. */
function titleLines(f: FilmFacts, what: string): string[] {
  const lines = [what, `${whoWords(f.who)} ${RULE_WORDS[f.rule].title}`];
  const fixer = isBug(f.name) && f.fixer ? fixerLine(f.fixer) : "";
  if (fixer) lines.push(`Fix: ${fixer}`);
  return lines;
}

/** Every caption of one clip; all numbers come from the facts in the run log. */
export function captions(f: FilmFacts): Captions {
  const what = isBug(f.name) ? `Bug ${bugLabel(f.name)}` : `Recording ${f.name}`;
  return {
    heading: `${what} · seed ${f.seed} · night ${f.night}`,
    left: { label: label("Before", f.before.commit), fact: factText(f.rule, f.who, f.before) },
    right: { label: label("After", f.after.commit), fact: factText(f.rule, f.who, f.after) },
    slow: `Slowed down ${f.slowFactor} times`,
    title: titleLines(f, what),
  };
}
