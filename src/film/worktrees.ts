import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { projectPath } from "../safety/paths.ts";
import { checkCommit, programPath } from "../safety/programs.ts";

const git = (dir: string, args: string[]): string =>
  execFileSync(programPath("git"), ["-C", projectPath(dir, "game folder"), ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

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
  const path = projectPath(join(workDir, name), "film worktree");
  if (existsSync(path)) removeWorktree(gameDir, path);
  mkdirSync(dirname(path), { recursive: true });
  git(gameDir, ["worktree", "add", "--detach", "--quiet", path, checkCommit(commit)]);
  symlinkSync(join(projectPath(gameDir, "game folder"), "node_modules"), join(path, "node_modules"));
  return path;
}

/** A path git printed, checked to be in the project; null when it is not. */
function checkedPath(p: string): string | null {
  try {
    return projectPath(p, "worktree");
  } catch {
    return null;
  }
}

/** Worktrees git lists under `dir`: those a crashed film left behind. */
export function worktreesUnder(gameDir: string, dir: string): string[] {
  const prefix = dir.endsWith("/") ? dir : `${dir}/`;
  return git(gameDir, ["worktree", "list", "--porcelain"])
    .split("\n")
    .filter((l) => l.startsWith("worktree "))
    .map((l) => checkedPath(l.slice(9)))
    .filter((p): p is string => p !== null && p.startsWith(prefix));
}

/** Remove a film worktree, and git's note of it. */
export function removeWorktree(gameDir: string, path: string): void {
  const real = projectPath(path, "film worktree");
  try {
    git(gameDir, ["worktree", "remove", "--force", real]);
  } catch {
    /* not a worktree any more: just remove the folder */
  }
  rmSync(real, { recursive: true, force: true });
  git(gameDir, ["worktree", "prune"]);
}
