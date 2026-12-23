import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { appendFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { bugLabel, roundId } from "../bugs/rounds.ts";
import { isInside, projectPath } from "../safety/paths.ts";
import { COMMIT_RE, checkBranch, checkCommit, programPath } from "../safety/programs.ts";

/** Lines a commit message of this tool carries, so the log can be searched for a bug: "Bug: B001", "Bug: B001 (round 2)". */
export const bugLine = (bug: string): string => `Bug: ${bugLabel(bug)}`;

/** The bug (or round) a commit message names, from its bug line. */
export function bugOfMessage(message: string): string | null {
  const m = /^Bug: (B\d{3,6})(?: \(round (\d{1,2})\))?$/m.exec(message);
  return m ? roundId(m[1]!, m[2] ? Number(m[2]) : 1) : null;
}

/** Files the worktree keeps for the Fixer that must never be committed. */
const EXCLUDES = ["/.playtest/"];

export interface CommitInfo {
  sha: string;
  body: string;
}

/** The game's git repository: branches, worktrees and commits, with git started by absolute path. */
export class GameRepo {
  readonly dir: string;

  constructor(dir: string) {
    this.dir = projectPath(dir, "game folder");
  }

  git(args: string[], cwd: string = this.dir): string {
    return execFileSync(programPath("git"), ["-C", projectPath(cwd, "git folder"), ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    });
  }

  /** git, or null when it exits non-zero. */
  tryGit(args: string[], cwd: string = this.dir): string | null {
    try {
      return this.git(args, cwd);
    } catch {
      return null;
    }
  }

  sha(ref: string, cwd: string = this.dir): string {
    return checkCommit(this.git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], cwd).trim());
  }

  branchExists(branch: string): boolean {
    return this.tryGit(["rev-parse", "--verify", "--quiet", `refs/heads/${checkBranch(branch)}`]) !== null;
  }

  currentBranch(): string | null {
    return this.tryGit(["symbolic-ref", "--short", "-q", "HEAD"])?.trim() || null;
  }

  isClean(cwd: string = this.dir): boolean {
    return this.git(["status", "--porcelain"], cwd).trim() === "";
  }

  /**
   * Make sure the night's branch exists (from the pinned commit) and is checked out
   * in the game folder, so the Players play its tip.
   */
  useNightBranch(branch: string, base: string): void {
    checkBranch(branch);
    if (!this.branchExists(branch)) this.git(["branch", branch, this.sha(checkCommit(base))]);
    if (this.currentBranch() === branch) return;
    if (!this.isClean()) throw new Error(`the game folder has changes; commit or stash them before the night (${this.dir})`);
    this.git(["checkout", "--quiet", branch]);
  }

  /** Never commit the Fixer's scratch folder. */
  async addExcludes(): Promise<void> {
    const common = this.git(["rev-parse", "--git-common-dir"]).trim();
    const file = join(isAbsolute(common) ? common : resolve(this.dir, common), "info/exclude");
    mkdirSync(join(file, ".."), { recursive: true });
    const have = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
    const missing = EXCLUDES.filter((e) => !have.includes(e));
    if (missing.length) await appendFile(file, `${have.length && have.at(-1) !== "" ? "\n" : ""}${missing.join("\n")}\n`);
  }

  worktreePaths(): string[] {
    return this.git(["worktree", "list", "--porcelain"])
      .split("\n")
      .filter((l) => l.startsWith("worktree "))
      .map((l) => l.slice("worktree ".length));
  }

  /** A fresh worktree on `branch`, reset to `start`. Whatever was at the path before is removed first. */
  addWorktree(path: string, branch: string, start: string): void {
    this.removeWorktree(path);
    this.git(["worktree", "add", "--quiet", "-B", checkBranch(branch), path, checkCommit(start)]);
    const modules = join(this.dir, "node_modules");
    if (existsSync(modules)) symlinkSync(modules, join(path, "node_modules")); // the game's tests use the game's own packages
  }

  /** A worktree at one commit, on no branch, for checking an old version. */
  addDetached(path: string, sha: string): void {
    this.removeWorktree(path);
    this.git(["worktree", "add", "--quiet", "--detach", path, checkCommit(sha)]);
  }

  /** Remove a worktree and its folder; a path that is not a worktree is just deleted. Callers pass paths under the run folder. */
  removeWorktree(path: string): void {
    this.tryGit(["worktree", "remove", "--force", "--force", path]);
    if (existsSync(path)) rmSync(path, { recursive: true, force: true });
    this.tryGit(["worktree", "prune"]);
  }

  /** Worktrees git knows under `root`, and folders there it no longer knows (half made before a crash). */
  worktreesUnder(root: string): string[] {
    const known = this.worktreePaths().filter((p) => p !== root && isInside(root, p));
    const folders = existsSync(root) ? readdirSync(root).map((d) => join(root, d)) : [];
    return [...new Set([...known, ...folders])];
  }

  /** Commits on `branch` after `base`, oldest first. */
  commitsSince(base: string, branch: string): string[] {
    const out = this.git(["rev-list", "--reverse", `${checkCommit(base)}..${checkBranch(branch)}`]).trim();
    return out ? out.split("\n").map(checkCommit) : [];
  }

  /** Whether `version` is `commit` or comes after it; false for a version git does not know. */
  contains(version: string, commit: string): boolean {
    if (!COMMIT_RE.test(version) || !COMMIT_RE.test(commit)) return false;
    return this.tryGit(["merge-base", "--is-ancestor", commit, version]) !== null;
  }

  message(sha: string): string {
    return this.git(["log", "-1", "--format=%B", checkCommit(sha)]);
  }

  /** The commit on `branch` whose message names the bug, if any. */
  findBugCommit(branch: string, bug: string): string | null {
    const out = this.git(["log", "--format=%H%x00%B%x1e", checkBranch(branch)]);
    for (const entry of out.split("\x1e")) {
      const [sha, body] = entry.trim().split("\0");
      if (sha && body?.split("\n").includes(bugLine(bug))) return checkCommit(sha);
    }
    return null;
  }

  /** Files changed against `base` in a worktree, untracked files included. */
  changedFiles(worktree: string, base: string): string[] {
    const tracked = this.git(["diff", "--name-only", checkCommit(base)], worktree).split("\n");
    const untracked = this.git(["ls-files", "--others", "--exclude-standard"], worktree).split("\n");
    return [...new Set([...tracked, ...untracked].filter(Boolean))];
  }

  /**
   * Files git ignores under these folders of a worktree (a folder that is all ignored
   * comes as one entry). They are on disk, so the Judge's replays and tests see them,
   * but `git add` never commits them.
   */
  ignoredFiles(worktree: string, folders: readonly string[]): string[] {
    return this.git(["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "--", ...folders], worktree).split("\n").filter(Boolean);
  }

  /** The user's git identity, or the tool's own when none is set. */
  private identity(cwd: string): string[] {
    const email = this.tryGit(["config", "user.email"], cwd)?.trim();
    return email ? [] : ["-c", "user.name=All-Night Playtest", "-c", "user.email=playtest@localhost"];
  }

  /** Stage only these folders and commit. Returns the new commit. */
  commit(worktree: string, folders: string[], message: string): string {
    this.git(["add", "--all", "--", ...folders.filter((f) => existsSync(join(worktree, f)))], worktree);
    this.git([...this.identity(worktree), "commit", "--quiet", "--no-verify", "-m", message], worktree);
    return this.sha("HEAD", worktree);
  }

  /**
   * Move the night's branch forward to `sha`, a child of its tip. When the branch is
   * checked out in the game folder this is a fast-forward there (no merge commit),
   * so the Players see the new files; otherwise the ref is moved only if it is still at `oldTip`.
   */
  advance(branch: string, sha: string, oldTip: string): void {
    if (this.currentBranch() === checkBranch(branch)) this.git(["merge", "--ff-only", "--quiet", checkCommit(sha)]);
    else this.git(["update-ref", `refs/heads/${branch}`, checkCommit(sha), checkCommit(oldTip)]);
  }
}
