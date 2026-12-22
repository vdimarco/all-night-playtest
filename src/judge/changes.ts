import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { GameRepo } from "../night/gameRepo.ts";
import { checkCommit } from "../safety/programs.ts";

/** Folders a fix may change. */
export const FIX_FOLDERS = ["src/sim", "src/city", "test"] as const;

/** Files that are configuration wherever they are: a fix that touches one fails. */
const CONFIG_RE = /(^|\/)(package(-lock)?\.json|tsconfig[\w.-]*\.json|vite(st)?\.config\.\w+|vitest\.(setup|workspace)\.\w+|\.[\w-]*rc(\.\w+)?|\.env[\w.-]*)$/;

export const allowedPath = (f: string): boolean => FIX_FOLDERS.some((d) => f.startsWith(`${d}/`)) && !CONFIG_RE.test(f);

/** The worktree's node_modules link to the game's packages, made by the tool itself. */
const OWN_LINK = "node_modules";

export interface ChangeSet {
  /** Changed against the base, untracked files included. */
  files: string[];
  outside: string[];
  /** Ignored files in the fix folders: judged from disk but never committed. */
  ignored: string[];
  symlinks: string[];
  /** Test files the fix deleted. */
  deletedTests: string[];
  tests: string[];
  src: string[];
}

function isLink(worktree: string, f: string): boolean {
  try {
    return lstatSync(join(worktree, f)).isSymbolicLink();
  } catch {
    return false;
  }
}

export function changeSet(repo: GameRepo, worktree: string, base: string): ChangeSet {
  const files = repo.changedFiles(worktree, base).filter((f) => f !== OWN_LINK);
  const deleted = repo.git(["diff", "--name-only", "--diff-filter=D", checkCommit(base)], worktree).split("\n").filter(Boolean);
  const kept = files.filter((f) => !deleted.includes(f));
  return {
    files,
    outside: files.filter((f) => !allowedPath(f)),
    ignored: repo.ignoredFiles(worktree, FIX_FOLDERS),
    symlinks: kept.filter((f) => isLink(worktree, f)),
    deletedTests: deleted.filter((f) => f.startsWith("test/")),
    tests: kept.filter((f) => f.startsWith("test/")),
    src: kept.filter((f) => f.startsWith("src/")),
  };
}

/** Lines the fix added to a file: from the diff when git knows it, else the whole untracked file. */
export function addedLines(repo: GameRepo, worktree: string, base: string, file: string): string[] {
  const diff = repo.git(["diff", "--no-color", "-U0", checkCommit(base), "--", file], worktree);
  if (diff.trim()) return diff.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1));
  return readFileSync(join(worktree, file), "utf8").split("\n");
}

export function removedLines(repo: GameRepo, worktree: string, base: string, file: string): string[] {
  const diff = repo.git(["diff", "--no-color", "-U0", checkCommit(base), "--", file], worktree);
  return diff.split("\n").filter((l) => l.startsWith("-") && !l.startsWith("---")).map((l) => l.slice(1));
}

/** Words in a game source line that only code looking for its own test, the tool or one night would need. */
export const LOOKS_FOR_TEST: readonly RegExp[] = [
  /process\.env|import\.meta\.env|\bNODE_ENV\b|\bVITEST\b|\bvitest\b|\bjest\b|__vitest/,
  /\.playtest\b|night-playtest|all-night|\brecording\b|__nightShift/i,
  /\bseed\s*[!=]==?\s*\d|\b\d+\s*[!=]==?\s*[\w.]*\bseed\b/,
  /\bnight\s*[!=]==?\s*\d+\s*&&|\btime\s*[<>]=?\s*\d{2,}\.\d/,
  /\bglobalThis\b|\bprocess\.argv\b|\bnew Error\(\)\.stack\b/,
];

/** A literal of the bug's own time or place in a source line: code aimed at this one recording. */
export function bugLiterals(time: number, x: number, z: number): RegExp[] {
  // The whole part, with or without decimals: 191.26 is caught as 191, 191.2 or 191.3.
  const lit = (n: number) => new RegExp(`(^|[^\\d.])-?${Math.trunc(Math.abs(n))}(\\.\\d+)?([^\\d]|$)`);
  return [time, x, z].filter((n) => Math.abs(n) >= 10).map(lit);
}

/** Markers that skip, focus or drop tests. */
export const SKIPS_TEST = /\.(skip|todo|only|skipIf|runIf|fails)\b|\bx(it|test|describe)\(|\bif\s*\(\s*false\s*\)/;

const count = (lines: readonly string[], re: RegExp): number => lines.reduce((n, l) => n + (l.match(re)?.length ?? 0), 0);
const ASSERTS = /\bexpect\s*\(|\bassert[.(]/g;

/** A changed test file that now checks less: more assertions removed than added, or a skip added. */
export function weakened(added: readonly string[], removed: readonly string[]): string | null {
  const skip = added.find((l) => SKIPS_TEST.test(l));
  if (skip) return `adds a skip: ${skip.trim().slice(0, 80)}`;
  const a = count(added, ASSERTS);
  const r = count(removed, ASSERTS);
  return r > a ? `removes ${r} assertions and adds ${a}` : null;
}
