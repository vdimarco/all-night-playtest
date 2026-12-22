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

/** Tirion's arguments. Never --allow-network. */
export function tirionArgs(worktree: string, promptFile: string, seconds: number): string[] {
  return [
    "--cd", worktree, "--access", "workspace", "--shell-sandbox", "required",
    "--prompt-permission-mode", "allow-and-record", "--format", "result-json",
    "--timeout", String(seconds), "--prompt", `@${promptFile}`,
  ];
}

const SESSION_RE = /^[\w.-]{1,120}$/;

/** One printable line of at most 200 characters. */
export function oneLine(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
}

/** The line Tirion was asked to end with, else its first line. */
export function changedLine(finalText: string): string {
  const marked = /^CHANGED:\s*(.+)$/m.exec(finalText)?.[1];
  const first = finalText.split("\n").find((l) => l.trim() !== "");
  return oneLine(marked ?? first ?? "") || "no description";
}

function numbers(v: unknown): Record<string, number> {
  if (typeof v !== "object" || v === null) return {};
  return Object.fromEntries(Object.entries(v).filter(([k, n]) => /^\w{1,60}$/.test(k) && typeof n === "number" && Number.isFinite(n)));
}

/** The checked fields of Tirion's result JSON; anything else in it is dropped. */
export function parseResultJson(stdout: string): Pick<FixerResult, "sessionId" | "outcome" | "changed" | "usage"> {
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
  };
}

function statusOf(exitCode: number, runStatus: string): FixerStatus {
  if (runStatus === "timed_out") return "timed_out";
  if (runStatus === "cancelled") return "cancelled";
  if (exitCode === EXIT_UNAVAILABLE) return "unavailable";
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
  const args = ["-i", ...assignments, fixerProgramPath(s.program), ...s.args, ...tirionArgs(run.worktree, run.promptFile, Math.max(30, s.minutesPerRun * 60 - 30))];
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
    return { status: statusOf(exitCode, r?.status ?? done.status), exitCode, seconds: (performance.now() - t0) / 1000, ...parseResultJson(r?.stdout ?? "") };
  } finally {
    supervisor.dispose();
    await sandbox.dispose();
  }
}
