import { readdirSync, realpathSync } from "node:fs";
import { isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { NAME_RE, rebuilt } from "./fresh.ts";

/** The project folder, with symlinks resolved. */
export const PROJECT_ROOT = realpathSync(resolve(import.meta.dirname, "../.."));

/**
 * The entry of folder `dir` named `name`, as the folder lists it; null when there is
 * none or `dir` is a file. A folder that cannot be listed (a dangling link, no read
 * permission) throws: what lies below it cannot be resolved.
 */
function listed(dir: string, name: string): string | null {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOTDIR") return null;
    throw e;
  }
  return names.find((n) => n === name) ?? null;
}

/**
 * The real path of an absolute path. It is built anew, never passed on: each part
 * that exists is the name its folder lists, symlinks resolved; each missing part is
 * rebuilt from a strict name pattern. A dangling link or an odd missing name is refused.
 */
function realOf(abs: string): string {
  // Below the project folder the walk starts there, so the folders above it are never listed.
  const start = isInside(PROJECT_ROOT, abs) ? PROJECT_ROOT : parse(abs).root;
  const parts = relative(start, abs).split(sep).filter((x) => x !== "");
  let head = start;
  let k = 0;
  for (; k < parts.length; k++) {
    const name = listed(head, parts[k]!);
    if (name === null) break;
    head = join(head, name);
  }
  const tail = parts.slice(k).map((part) => {
    const name = rebuilt(part, NAME_RE);
    if (name === null) throw new Error("a missing part is not a plain name");
    return name;
  });
  return join(realpathSync(head), ...tail);
}

/** True when `p` is `root` or inside it. Both must be absolute and resolved. */
export function isInside(root: string, p: string): boolean {
  const rel = relative(root, p);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * Resolve a path that came from the command line, a recording, the queue, the log
 * or a settings file, and refuse anything outside the project folder once symlinks
 * are resolved. Returns the real absolute path.
 */
export function projectPath(p: string, what = "path"): string {
  if (typeof p !== "string" || p === "" || p.includes("\0")) throw new Error(`${what} is not a usable path`);
  let real: string;
  try {
    real = realOf(resolve(p));
  } catch {
    throw new Error(`${what} cannot be resolved (a dangling link, or a missing part that is not a plain name?)`);
  }
  if (!isInside(PROJECT_ROOT, real)) throw new Error(`${what} is outside the project folder`);
  return real;
}
