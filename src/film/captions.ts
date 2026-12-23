import { bugLabel } from "../bugs/rounds.ts";
import type { RuleName } from "../rules/types.ts";
import { BUG_RE } from "../safety/programs.ts";

/** What one version did in the clip, as measured by the headless replay. */
export interface SideFact {
  commit: string;
  /** The bug's finding on this version, or null when the rule was not broken. */
  finding: { step: number; time: number; seconds: number; detail?: string } | null;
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
  /** The bug and the measured sentence. */
  title: string[];
  /** What the Fixer changed, up to two lines; empty when not a bug or not known. */
  fix: string[];
}

/** "person" -> "The person", "police 3" -> "Police car 3", "traffic 1 + police 2" -> "Traffic car 1 and police car 2". */
export function whoWords(who: string): string {
  const [first, ...more] = who.split(" + ").map(oneWho);
  const rest = more.map((w) => `${w[0]!.toLowerCase()}${w.slice(1)}`);
  return [first!, ...rest].join(" and ");
}

function oneWho(who: string): string {
  const [kind, number, ...rest] = who.split(" ");
  if (CAR_KINDS.has(kind!) && isWholeNumber(number) && rest.length === 0) return `${kind![0]!.toUpperCase()}${kind!.slice(1)} car ${number}`;
  if (who === "player car") return "The player's car";
  return `The ${who}`;
}

const isWholeNumber = (s: string | undefined): boolean => s !== undefined && s !== "" && [...s].every((c) => c >= "0" && c <= "9");

const CAR_KINDS = new Set(["parked", "police", "traffic"]);

const secs = (n: number): string => `${n.toFixed(2)} s`;

/** A number from a rule's detail, or null. */
function numberAt(words: readonly string[], k: number): number | null {
  const n = Number(words[k]);
  return words[k] !== undefined && words[k] !== "" && Number.isFinite(n) ? n : null;
}

/** The jump rule's "moved 4.12 m in one step, speed allows 2.10 m", as numbers; null when the text is not that. */
export function jumpMetres(detail: string | undefined): { moved: number; allowed: number } | null {
  const w = (detail ?? "").split(" ");
  if (w.length !== 10 || w[0] !== "moved" || w[7] !== "allows") return null;
  const moved = numberAt(w, 1);
  const allowed = numberAt(w, 8);
  return moved !== null && allowed !== null ? { moved, allowed } : null;
}

/** One decimal, or two when one would make the two numbers look the same. */
function metrePair(a: number, b: number): [string, string] {
  const digits = a.toFixed(1) === b.toFixed(1) ? 2 : 1;
  return [a.toFixed(digits), b.toFixed(digits)];
}

/** Printable characters only, at most `max` of them. */
function plain(text: string, max: number): string {
  const printable = [...text].map((c) => (c < " " || c === "\u007f" ? " " : c)).join("");
  return printable.split(" ").filter((w) => w !== "").join(" ").slice(0, max);
}

type Measured = NonNullable<SideFact["finding"]>;

const SENTENCES: Record<RuleName, (who: string, f: Measured) => string> = {
  "inside-building": (who, f) => `${who} was inside a building for ${secs(f.seconds)}`,
  jump: (who, f) => {
    const m = jumpMetres(f.detail);
    if (!m) return `${who} moved further in one step than its speed allows`;
    const [moved, allowed] = metrePair(m.moved, m.allowed);
    return `${who} was thrown ${moved} m in one step (its speed allows ${allowed} m)`;
  },
  overlap: (who, f) => {
    const depth = numberAt((f.detail ?? "").split(" "), 2);
    return `${who} overlapped for ${secs(f.seconds)}${depth === null ? "" : ` (${depth.toFixed(2)} m deep at first)`}`;
  },
  stuck: (who, f) => `${who} was stuck for ${secs(f.seconds)}`,
  "endless-night": (_who, f) => `The night had not ended after ${clock(f.time)}`,
  "not-a-number": (who, f) => `${who} got a broken number${f.detail ? ` (${plain(f.detail, 60)})` : ""}`,
};

/** What was measured, in one plain sentence with no time of night: "Traffic car 1 was thrown 4.1 m in one step (its speed allows 2.1 m)". */
export function measuredSentence(rule: RuleName, who: string, f: Measured): string {
  return SENTENCES[rule](whoWords(who), f);
}

/** Game time as "4 min 38 s". */
export function clock(seconds: number): string {
  const whole = Math.floor(seconds);
  const m = Math.floor(whole / 60);
  return m > 0 ? `${m} min ${whole % 60} s` : `${whole} s`;
}

/** The measured fact for one side, in plain words. */
export function factText(rule: RuleName, who: string, side: SideFact): string {
  if (!side.finding) return "Same presses, no bug";
  const sentence = measuredSentence(rule, who, side.finding);
  return rule === "endless-night" ? sentence : `${sentence}, ${clock(side.finding.time)} into the night`;
}

const label = (word: string, commit: string): string => `${word} (${commit.slice(0, 7)})`;
/** A bug, or a later round of one: B001, B001r2. */
export const isBug = (name: string): boolean => BUG_RE.test(name);

/** Longest Fixer line on the title card, characters, and how many lines: about 130 characters in all. */
export const FIXER_LINE_MAX = 65;
export const FIXER_LINES = 2;

/** Words of printable characters; a word longer than `max` is cut to fit. */
function wordsOf(text: string, max: number): string[] {
  const printable = [...text].map((c) => (c < " " || c === "\u007f" ? " " : c)).join("");
  return printable.split(" ").filter((w) => w !== "").map((w) => (w.length > max ? `${w.slice(0, max - 1)}…` : w));
}

/** As many whole words from `words[k]` on as fit in `max` characters; returns the line and the next word's index. */
function fillLine(words: readonly string[], k: number, max: number): [string, number] {
  let line = "";
  for (; k < words.length; k++) {
    const next = line ? `${line} ${words[k]}` : words[k]!;
    if (next.length > max) break;
    line = next;
  }
  return [line, k];
}

/** The line ended with an ellipsis, dropping whole words until it fits in `max`. */
function cutLine(line: string, max: number): string {
  const words = line.split(" ");
  while (words.length > 1 && words.join(" ").length > max - 1) words.pop();
  return `${words.join(" ").slice(0, max - 1)}…`;
}

/**
 * The Fixer's own words, "Fix: " first, on up to `lines` lines of `max`
 * characters: printable characters only, spaces collapsed, cut at a word end
 * with an ellipsis when too long.
 */
export function fixerLines(text: string, max = FIXER_LINE_MAX, lines = FIXER_LINES): string[] {
  const words = wordsOf(text, max);
  if (words.length === 0) return [];
  const all = ["Fix:", ...words];
  const out: string[] = [];
  let k = 0;
  while (k < all.length && out.length < lines) {
    const [line, next] = fillLine(all, k, max);
    out.push(line);
    k = next;
  }
  if (k < all.length) out[out.length - 1] = cutLine(out.at(-1)!, max);
  return out;
}

/** The title card: the bug, and what went wrong, measured, in plain words. */
function titleLines(f: FilmFacts, what: string): string[] {
  return f.before.finding ? [what, measuredSentence(f.rule, f.who, f.before.finding)] : [what];
}

/** Every caption of one clip; all numbers come from the facts in the run log. */
export function captions(f: FilmFacts): Captions {
  const what = isBug(f.name) ? `Bug ${bugLabel(f.name)}` : `Recording ${f.name}`;
  return {
    heading: `${what} · seed ${f.seed} · night ${f.night}`,
    left: { label: label("Before", f.before.commit), fact: factText(f.rule, f.who, f.before) },
    right: { label: label("After", f.after.commit), fact: factText(f.rule, f.who, f.after) },
    slow: f.rule === "jump" ? `Slowed down ${f.slowFactor} times, held after the jump` : `Slowed down ${f.slowFactor} times`,
    title: titleLines(f, what),
    fix: isBug(f.name) && f.fixer ? fixerLines(f.fixer) : [],
  };
}
