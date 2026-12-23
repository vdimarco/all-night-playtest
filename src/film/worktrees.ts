import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { programPath } from "../safety/programs.ts";
import { checkCommit } from "../safety/programs.ts";

const git = (dir: string, args: string[]): string =>
  execFileSync(programPath("git"), ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** Whether `dir` is a git checkout that has `commit`. */
export function hasCommit(dir: string, commit: string): boolean {
  try {
    git(dir, ["cat-file", "-e", `${checkCommit(commit)}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

/** The full sha of a commit in the game repo. */
export const fullSha = (gameDir: string, commit: string): string => git(gameDir, ["rev-parse", `${checkCommit(commit)}^{commit}`]);

/** A detached worktree of `commit` at workDir/name, using the game's node_modules for vite. */
export function addWorktree(gameDir: string, workDir: string, name: string, commit: string): string {
  const path = join(workDir, name);
  if (existsSync(path)) removeWorktree(gameDir, path);
  mkdirSync(workDir, { recursive: true });
  git(gameDir, ["worktree", "add", "--detach", "--quiet", path, checkCommit(commit)]);
  symlinkSync(join(gameDir, "node_modules"), join(path, "node_modules"));
  return path;
}

/** Worktrees git lists under `dir`: those a crashed film left behind. */
export function worktreesUnder(gameDir: string, dir: string): string[] {
  const prefix = dir.endsWith("/") ? dir : `${dir}/`;
  return git(gameDir, ["worktree", "list", "--porcelain"])
    .split("\n")
    .filter((l) => l.startsWith("worktree "))
    .map((l) => l.slice(9))
    .filter((p) => p.startsWith(prefix));
}

/** Remove a film worktree, and git's note of it. */
export function removeWorktree(gameDir: string, path: string): void {
  try {
    git(gameDir, ["worktree", "remove", "--force", path]);
  } catch {
    /* not a worktree any more: just remove the folder */
  }
  rmSync(path, { recursive: true, force: true });
  git(gameDir, ["worktree", "prune"]);
}
