import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Message, ModelProvider, ModelRequest, ModelResponse } from "@future-agi/omega-core";
import { fixerEnv } from "../night/fixer.ts";
import { firstExecutable } from "../safety/programs.ts";

export const DEFAULT_AGENT_MODEL = "claude-sonnet-5-5";

/** Folders the claude program is looked up in: never PATH. */
export const CLAUDE_DIRS = (): string[] => [
  join(homedir(), ".local/bin"), join(homedir(), ".claude/local"), join(homedir(), ".local/state/omarchy/agent-accounts/bin"),
  "/usr/local/bin", "/usr/bin", "/bin",
];

/**
 * claude's arguments: print mode started clean (no personal instructions, hooks,
 * plugins, MCP servers or saved session), the request's system text as the whole
 * system prompt, JSON out, no tools at all, one model. The rest goes on stdin.
 */
export const claudeArgs = (model: string, system: string): string[] => [
  "-p", "--safe-mode", "--strict-mcp-config", "--no-session-persistence", "--system-prompt", system,
  "--output-format", "json", "--tools", "", "--model", model,
];

/** A failed claude run, with claude's own error text. Callers find it in an error's causes (see agentErrorText). */
export class ClaudeCallError extends Error {
  readonly code = "claude_call_failed";
}

/** claude's own words when the error, or one of its causes, is a failed claude run; else the error's message. */
export function agentErrorText(e: unknown): string {
  for (let c: unknown = e, k = 0; c && k < 8; c = (c as { cause?: unknown }).cause, k++) if (c instanceof ClaudeCallError) return c.message;
  return e instanceof Error ? e.message : String(e);
}

export interface ProcessOutput {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Starts a program with an explicit environment and a time limit. Tests swap it for a fake. */
export type Spawner = (program: string, args: string[], o: { cwd: string; env: Record<string, string>; stdin: string; timeoutMs: number }) => Promise<ProcessOutput>;

export const spawnProcess: Spawner = (program, args, o) =>
  new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd: o.cwd, env: o.env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, o.timeoutMs);
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
    child.stdin.end(o.stdin);
  });

export interface ClaudeProviderOptions {
  model?: string;
  /** Scratch folder the program runs in, so it sees no project files. */
  scratch: string;
  timeoutMs?: number;
  /** Absolute path of claude; looked up in CLAUDE_DIRS when left out. */
  program?: string;
  spawner?: Spawner;
}

const text = (m: Message): string => (typeof m.content === "string" ? m.content : m.content.map((p) => ("text" in p && typeof p.text === "string" ? p.text : "")).join(""));

/** The request's system messages, for --system-prompt. */
export function systemOf(request: ModelRequest): string {
  return request.messages.filter((m) => m.role === "system").map(text).join("\n\n");
}

/** The rest of the conversation for stdin: one turn as it is, more turns each with its role. */
export function promptOf(request: ModelRequest): string {
  const turns = request.messages.filter((m) => m.role !== "system");
  if (turns.length === 1) return text(turns[0]!);
  return turns.map((m) => `[${m.role}]\n${text(m)}`).join("\n\n");
}

const short = (s: string): string => s.trim().replace(/\s+/g, " ").slice(0, 400);

/** The answer text from claude's JSON output; throws when the run failed. */
export function resultOf(out: ProcessOutput): string {
  if (out.timedOut) throw new ClaudeCallError("claude ran past its time limit");
  let v: { result?: unknown; is_error?: unknown; subtype?: unknown } = {};
  try {
    v = JSON.parse(out.stdout.trim()) as typeof v;
  } catch {
    throw new ClaudeCallError(`claude gave no JSON (exit ${out.code}): ${short(out.stderr || out.stdout) || "no output"}`);
  }
  if (v.is_error === true || out.code !== 0 || typeof v.result !== "string") {
    const said = [typeof v.result === "string" ? v.result : "", typeof v.subtype === "string" ? `(${v.subtype})` : "", out.stderr].filter((s) => s.trim()).join(" ");
    throw new ClaudeCallError(`claude failed (exit ${out.code}): ${short(said) || "no error text"}`);
  }
  return v.result;
}

/**
 * A ModelProvider that runs the claude command line program on the owner's
 * Claude subscription: no API key is held. No tools, a time limit, a scratch
 * working folder, and the same short environment as the Fixer.
 */
export function claudeProvider(o: ClaudeProviderOptions): ModelProvider {
  const model = o.model ?? DEFAULT_AGENT_MODEL;
  const spawner = o.spawner ?? spawnProcess;
  const timeoutMs = o.timeoutMs ?? 120_000;
  return {
    id: `claude-cli:${model}`,
    supports: ["text"],
    billing: "free",
    generate: async (request: ModelRequest): Promise<ModelResponse> => {
      mkdirSync(o.scratch, { recursive: true });
      const program = o.program ?? firstExecutable(CLAUDE_DIRS(), "claude");
      const out = await spawner(program, claudeArgs(model, systemOf(request)), { cwd: o.scratch, env: fixerEnv(process.env, model), stdin: promptOf(request), timeoutMs });
      return { content: resultOf(out) };
    },
  };
}
