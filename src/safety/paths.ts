import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/** The project folder, with symlinks resolved. */
export const PROJECT_ROOT = realpathSync(resolve(import.meta.dirname, "../.."));

function exists(p: string): boolean {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/** The real path: symlinks resolved in the part that exists, the missing rest joined on. A dangling link is refused. */
function realOf(p: string): string {
  let head = p;
  const tail: string[] = [];
  while (!exists(head)) {
    const up = dirname(head);
    if (up === head) break;
    tail.unshift(basename(head));
    head = up;
  }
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
    throw new Error(`${what} cannot be resolved (a dangling link?)`);
  }
  if (!isInside(PROJECT_ROOT, real)) throw new Error(`${what} is outside the project folder`);
  return real;
}
