import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** The only folders a helper program is started from: never PATH. */
const SYSTEM_DIRS = ["/usr/bin", "/bin", "/usr/local/bin"] as const;

/** Programs the tool starts, each looked up by name in the fixed folders. */
export type Program = "git" | "env" | "chromium" | "ffmpeg" | "ffprobe" | "taskset";

function isExecutable(p: string): boolean {
  try {
    accessSync(p, constants.X_OK);
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** The first executable file of that name in the folders, in order. */
export function firstExecutable(dirs: readonly string[], name: string): string {
  for (const dir of dirs) {
    const p = join(dir, name);
    if (isExecutable(p)) return p;
  }
  throw new Error(`${name} is not in ${dirs.join(", ")}`);
}

/** Absolute path of a helper program, from the fixed list of folders. */
export function programPath(name: Program): string {
  return firstExecutable(SYSTEM_DIRS, name);
}

/** The Fixer programs a settings file may name. `node` is this Node, for the stand-in Fixer in tests. */
export type FixerProgram = "tirion" | "node";

export function fixerProgramPath(name: FixerProgram): string {
  if (name === "node") return process.execPath;
  return firstExecutable([join(homedir(), ".local/bin"), ...SYSTEM_DIRS], "tirion");
}

export const COMMIT_RE = /^[0-9a-f]{7,40}$/;
const BRANCH_RE = /^playtest\/\d{4}-\d{2}-\d{2}(-B\d{3,6}(r\d{1,2})?)?$/;
/** A bug, or a later round of one: B001, B001r2. */
export const BUG_RE = /^B\d{3,6}(r\d{1,2})?$/;

function checked(re: RegExp, what: string, value: unknown): string {
  if (typeof value !== "string" || !re.test(value)) throw new Error(`not a valid ${what}`);
  return value;
}

export const checkCommit = (v: unknown): string => checked(COMMIT_RE, "commit", v);
export const checkBranch = (v: unknown): string => checked(BRANCH_RE, "playtest branch", v);
export const checkBug = (v: unknown): string => checked(BUG_RE, "bug number", v);
