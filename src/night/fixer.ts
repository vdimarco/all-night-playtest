import { homedir, userInfo } from "node:os";
import { LocalSandbox, SubagentSupervisor, createShellSubagentProfile } from "@future-agi/omega-core";
import { fixerProgramPath, programPath } from "../safety/programs.ts";
import type { FixerSettings } from "./settings.ts";

/** Exit code of Tirion when the plan's usage limit is reached or the provider connection is lost. */
export const EXIT_UNAVAILABLE = 75;

/** The only variables the Fixer gets. */
export const FIXER_ENV_NAMES = ["HOME", "USER", "LANG", "PATH", "TIRION_BUILD_PROVIDER_PROFILE", "TIRION_BUILD_BASE_MODEL"] as const;

export type FixerStatus = "done" | "failed" | "timed_out" | "cancelled" | "unavailable";

export interface FixerRun {
  bug: string;
  worktree: string;
  /** Absolute path of the prompt file, outside the worktree. */
  promptFile: string;
  settings: FixerSettings;
  signal?: AbortSignal;
  /** A Tirion session to resume instead of starting over. */
  resume?: string;
}

export interface FixerResult {
  status: FixerStatus;
  exitCode: number;
  seconds: number;
  sessionId: string | null;
  outcome: string | null;
  /** What Tirion said it changed, one line. */
  changed: string;
  usage: Record<string, number>;
  /** The result's error field, one line, when it had one. */
  error: string | null;
  /** When unavailable: seconds to wait before the next try. */
  waitSeconds: number;
}

/** The explicit environment: nothing else from the parent reaches the Fixer. */
export function fixerEnv(parent: NodeJS.ProcessEnv, model: string): Record<(typeof FIXER_ENV_NAMES)[number], string> {
  return {
    HOME: homedir(),
    USER: parent.USER ?? userInfo().username,
    LANG: parent.LANG ?? "C.UTF-8",
    PATH: parent.PATH ?? "/usr/bin:/bin",
    TIRION_BUILD_PROVIDER_PROFILE: "claude_code",
    TIRION_BUILD_BASE_MODEL: model,
  };
}

const SESSION_RE = /^[\w.-]{1,120}$/;

/** Tirion's arguments; with `resume`, the session goes on instead of a new one starting. Never --allow-network. */
export function tirionArgs(worktree: string, promptFile: string, seconds: number, resume?: string): string[] {
  if (resume !== undefined && !SESSION_RE.test(resume)) throw new Error("not a valid session id to resume");
  return [
    "--cd", worktree, "--access", "workspace", "--shell-sandbox", "required",
    "--prompt-permission-mode", "allow-and-record", "--format", "result-json",
    "--timeout", String(seconds), ...(resume ? ["--resume", resume, "--no-resume-picker"] : []), "--prompt", `@${promptFile}`,
  ];
}

/** Words of an error that mean the model provider was not there, not that the fix failed. */
export const PROVIDER_ERROR_RE = /provider|stream failed|connection|usage limit|rate limit|overloaded/i;
/** Of those, the ones that mean a limit of the plan: wait longer. */
export const LIMIT_ERROR_RE = /usage limit|rate limit/i;

/** Seconds to wait after the provider was not there: a usage or rate limit waits long, a dropped connection short. */
export function unavailableWait(error: string | null, s: Pick<FixerSettings, "retryWaitSeconds" | "connectionRetrySeconds">): number {
  if (error && !LIMIT_ERROR_RE.test(error) && PROVIDER_ERROR_RE.test(error)) return s.connectionRetrySeconds;
  return s.retryWaitSeconds;
}

/** One printable line of at most 200 characters. */
export function oneLine(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
}

/** The line Tirion was asked to end with, else its first line. */
export function changedLine(finalText: string): string {
  const marked = /^CHANGED:(.*)$/m.exec(finalText)?.[1]?.trim() || undefined;
  const first = finalText.split("\n").find((l) => l.trim() !== "");
  return oneLine(marked ?? first ?? "") || "no description";
}

function numbers(v: unknown): Record<string, number> {
  if (typeof v !== "object" || v === null) return {};
  return Object.fromEntries(Object.entries(v).filter(([k, n]) => /^\w{1,60}$/.test(k) && typeof n === "number" && Number.isFinite(n)));
}

/** The checked fields of Tirion's result JSON; anything else in it is dropped. */
export function parseResultJson(stdout: string): Pick<FixerResult, "sessionId" | "outcome" | "changed" | "usage" | "error"> {
  let v: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(stdout.trim());
    if (typeof parsed === "object" && parsed !== null) v = parsed as Record<string, unknown>;
  } catch {
    // not JSON: the run failed before it could answer
  }
  const session = typeof v.session_id === "string" && SESSION_RE.test(v.session_id) ? v.session_id : null;
  const status = (v.outcome as { status?: unknown } | undefined)?.status;
  return {
    sessionId: session,
    outcome: typeof status === "string" ? oneLine(status).slice(0, 40) : null,
    changed: changedLine(typeof v.final_text === "string" ? v.final_text : ""),
    usage: numbers(v.usage),
    error: errorOf(v.error),
  };
}

/** The error field: a string, or an object with a message. */
function errorOf(e: unknown): string | null {
  const text = typeof e === "string" ? e : typeof (e as { message?: unknown } | null)?.message === "string" ? (e as { message: string }).message : null;
  return text ? oneLine(text) : null;
}

/** Exit 75, or a failed run whose error speaks of the provider, is the provider not being there. */
export function statusOf(exitCode: number, runStatus: string, error: string | null = null): FixerStatus {
  if (runStatus === "timed_out") return "timed_out";
  if (runStatus === "cancelled") return "cancelled";
  if (exitCode === EXIT_UNAVAILABLE) return "unavailable";
  if (exitCode !== 0 && error && PROVIDER_ERROR_RE.test(error)) return "unavailable";
  return exitCode === 0 ? "done" : "failed";
}

/**
 * Run the Fixer once in the worktree: through Omega's SubagentSupervisor, with a
 * shell subagent profile, inside a LocalSandbox rooted at the worktree with
 * inheritEnv false. The program is started by `env -i` with the explicit list, so
 * not even the sandbox's own variables reach it.
 */
export async function runFixer(run: FixerRun): Promise<FixerResult> {
  const s = run.settings;
  const timeoutMs = s.minutesPerRun * 60_000;
  const env = fixerEnv(process.env, s.model);
  const envProgram = programPath("env");
  const assignments = Object.entries(env).map(([k, v]) => `${k}=${v}`);
  // Tirion stops itself a little before the hard limit, so it can still answer.
  const args = ["-i", ...assignments, fixerProgramPath(s.program), ...s.args, ...tirionArgs(run.worktree, run.promptFile, Math.max(30, s.minutesPerRun * 60 - 30), run.resume)];
  // No commandAllowlist: Omega's allowlist refuses any line that sets HOME, and `env -i` with the list is what keeps the environment small.
  const profile = createShellSubagentProfile({ id: "fixer", name: "Fixer (Tirion)", command: envProgram, args, timeoutMs });
  const sandbox = new LocalSandbox({ mode: "local", root: run.worktree, inheritEnv: false, env: {}, timeoutMs });
  const supervisor = new SubagentSupervisor({ maxDepth: 1, maxConcurrent: 1 });
  const t0 = performance.now();
  try {
    const started = await supervisor.start({
      task: `Fix bug ${run.bug}`, profile, sandbox, stdin: "", timeoutMs,
      metadata: { bug: run.bug }, ...(run.signal ? { signal: run.signal } : {}),
    });
    const done = await supervisor.wait(started.id);
    const r = done.result;
    const exitCode = r?.exitCode ?? 1;
    const parsed = parseResultJson(r?.stdout ?? "");
    const status = statusOf(exitCode, r?.status ?? done.status, parsed.error);
    // Exit 75 may say why only in its text; read that too for how long to wait.
    const why = parsed.error ?? (status === "unavailable" ? parsed.changed : null);
    return { status, exitCode, seconds: (performance.now() - t0) / 1000, ...parsed, waitSeconds: status === "unavailable" ? unavailableWait(why, s) : 0 };
  } finally {
    supervisor.dispose();
    await sandbox.dispose();
  }
}
