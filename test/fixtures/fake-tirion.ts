/**
 * A stand-in for Tirion. It checks it got Tirion's arguments, writes down the
 * environment it sees, and follows a plan file: per run, sleep (to be killed),
 * exit 75 (provider gone), make the fix, or change nothing.
 *
 * usage: node fake-tirion.ts --plan FILE <tirion arguments>
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { isInside, projectPath } from "../../src/safety/paths.ts";
import { byCodeUnit } from "../../src/util/order.ts";

interface Plan {
  /** What run n does: script[n-1], else the last entry. */
  /** "drop" makes the fix, then ends with exit 1 and a provider error, as a dropped connection does. */
  script: ("sleep" | "75" | "fix" | "nothing" | "drop")[];
  /** Counts runs across processes. */
  countFile: string;
  /** One JSON line per run with the sorted variable names and the bug's prompt check. */
  envFile: string;
  edit: { file: string; search: string; replace: string };
  test: { file: string; content: string };
}

const { values } = parseArgs({
  strict: true,
  options: {
    plan: { type: "string" }, cd: { type: "string" }, access: { type: "string" }, "shell-sandbox": { type: "string" },
    "prompt-permission-mode": { type: "string" }, format: { type: "string" }, timeout: { type: "string" }, prompt: { type: "string" },
    resume: { type: "string" }, "no-resume-picker": { type: "boolean" },
  },
});

function fail(why: string, code = 2): never {
  process.stderr.write(`fake-tirion: ${why}\n`);
  process.exit(code);
}

const expected = { access: "workspace", "shell-sandbox": "required", "prompt-permission-mode": "allow-and-record", format: "result-json" } as const;
for (const [k, v] of Object.entries(expected)) if (values[k as keyof typeof expected] !== v) fail(`--${k} must be ${v}`);
if (!values.plan || !values.cd || !values.timeout || !values.prompt?.startsWith("@")) fail("missing --plan, --cd, --timeout or --prompt @FILE");

/** Every path from the arguments or the plan, as the real nightly code takes them: rebuilt, and inside the project. */
const inProject = (p: string, what: string): string => {
  try {
    return projectPath(p, what);
  } catch (e) {
    return fail((e as Error).message);
  }
};

/** A file the plan names in the worktree, refused when it is outside it. */
const inWorktree = (cd: string, file: string, what: string): string => {
  const p = inProject(join(cd, file), what);
  return isInside(cd, p) ? p : fail(`${what} is outside --cd`);
};

const plan = JSON.parse(readFileSync(inProject(values.plan, "--plan"), "utf8")) as Plan;
const cd = inProject(values.cd, "--cd");
const countFile = inProject(plan.countFile, "countFile");
const envFile = inProject(plan.envFile, "envFile");
const runNumber = (existsSync(countFile) ? Number(readFileSync(countFile, "utf8")) : 0) + 1;
writeFileSync(countFile, String(runNumber));
const action = plan.script[runNumber - 1] ?? plan.script.at(-1) ?? "fix";
const prompt = readFileSync(inProject(values.prompt.slice(1), "--prompt"), "utf8");
appendFileSync(envFile, `${JSON.stringify({ run: runNumber, env: Object.keys(process.env).sort(byCodeUnit), cwd: process.cwd(), promptHasRule: prompt.includes("Rule:"), resume: values.resume ?? null })}\n`);

function answer(status: string, text: string, code: number, error?: string): never {
  const session = values.resume ?? `fake-${runNumber}`;
  process.stdout.write(JSON.stringify({ schema_version: 1, session_id: session, outcome: { status }, exit_code: code, final_text: text, usage: { input_tokens: 10, output_tokens: 5 }, ...(error ? { error } : {}) }));
  process.exit(code);
}

if (action === "75") answer("error", "provider connection lost", 75);
if (action === "sleep") await new Promise((r) => setTimeout(r, 120_000));
if (action === "nothing") answer("completed", "I looked and changed nothing.\nCHANGED: nothing", 0);

const file = inWorktree(cd, plan.edit.file, "edit.file");
const src = readFileSync(file, "utf8");
// A resumed session finds its own edit already there.
const already = values.resume !== undefined && src.includes(plan.edit.replace);
if (!already && !src.includes(plan.edit.search)) fail(`search text not in ${plan.edit.file}`);
if (!already) writeFileSync(file, src.replace(plan.edit.search, plan.edit.replace));
const testFile = inWorktree(cd, plan.test.file, "test.file");
mkdirSync(dirname(testFile), { recursive: true });
writeFileSync(testFile, plan.test.content);
if (action === "drop") answer("error", "", 1, "provider stream failed: Claude Code stopped before it answered");
answer("completed", `Fixed it.\nCHANGED: ${plan.edit.file}: ${plan.edit.replace.slice(0, 60)}`, 0);
