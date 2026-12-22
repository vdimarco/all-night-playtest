import {
  type AgentWorkflow, type AgentWorkflowCheckpoint, type AgentWorkflowRunOutput, AgentWorkflowRunner, FileWorkflowRunStore, OmegaRuntime,
  type ToolDefinition, ToolRegistry, type WorkflowRunRecord, defineWorkflow, inputStep, outputStep, tool, toolStep, workflowEdge,
  workflowRunCheckpoint,
} from "@future-agi/omega-core";
import { checkBug } from "../safety/programs.ts";
import { type NightContext, type StepOut, commitStep, filmStep, fixStep, judgeStep, refereeStep, shrinkStep } from "./bugSteps.ts";

/** The steps of one bug, in order. */
export const BUG_STEPS = ["shrink", "referee", "fix", "judge", "commit", "film"] as const;
export type BugStep = (typeof BUG_STEPS)[number];

const RUNNERS: Record<BugStep, (ctx: NightContext, bug: string) => Promise<StepOut>> = {
  shrink: shrinkStep, referee: refereeStep, fix: fixStep, judge: judgeStep, commit: commitStep, film: filmStep,
};

/** The bug a step is for: the workflow input for the first step, the previous tool result after that. */
export function bugOf(input: Record<string, unknown>): string {
  const content = input.content as Record<string, unknown> | undefined;
  return checkBug(input.bug ?? content?.bug);
}

function stepTool(ctx: NightContext, step: BugStep): ToolDefinition {
  return tool({
    name: `bug_${step}`,
    description: `The ${step} step of one bug.`,
    inputSchema: { type: "object", additionalProperties: true },
    execute: async (input: Record<string, unknown>) => ({ ...(await RUNNERS[step](ctx, bugOf(input))) }),
  }) as unknown as ToolDefinition;
}

const GO = { path: "output.content.next", equals: "go" };

/**
 * shrink -> referee -> fix -> judge -> commit -> film. A step that says "stop"
 * ends the run; a rejected fix goes back to fix while attempts remain.
 */
export function bugWorkflow(ctx: NightContext): { workflow: AgentWorkflow; tools: ToolDefinition[] } {
  const tools = BUG_STEPS.map((s) => stepTool(ctx, s));
  const steps = BUG_STEPS.map((s, k) => toolStep(s, tools[k]!));
  const edges = [
    workflowEdge("input", "shrink"),
    workflowEdge("shrink", "referee", { condition: GO }),
    workflowEdge("referee", "fix", { condition: GO }),
    workflowEdge("fix", "judge", { condition: GO }),
    { id: "judge-again", source: "judge", target: "fix", loop: { until: GO, maxPasses: ctx.settings.fixer.attemptsPerBug } },
    workflowEdge("judge", "commit", { condition: GO }),
    workflowEdge("commit", "film"),
    workflowEdge("film", "output"),
    ...(["shrink", "referee", "fix", "judge"] as const).map((s) => workflowEdge(s, "output", { kind: "fallback" })),
  ];
  const wf = defineWorkflow({ id: "one-bug", name: "one bug", steps: [inputStep("input"), ...steps, outputStep("output")], edges });
  return { workflow: wf.workflow, tools };
}

/** One stored run per bug, under this id, whatever id each resume gives itself. */
export const runIdOf = (bug: string): string => `bug-${checkBug(bug)}`;

const statusOf = (c: AgentWorkflowCheckpoint): "succeeded" | "failed" | "waiting" => {
  if (c.phase === "finished") return "succeeded";
  return c.phase === "failed" ? "failed" : "waiting";
};

export class BugWorkflows {
  readonly store: FileWorkflowRunStore;
  private readonly ctx: NightContext;
  private readonly graph: { workflow: AgentWorkflow; tools: ToolDefinition[] };

  constructor(ctx: NightContext, storeFile: string) {
    this.ctx = ctx;
    this.store = new FileWorkflowRunStore(storeFile);
    this.graph = bugWorkflow(ctx);
  }

  record(bug: string): Promise<WorkflowRunRecord | undefined> {
    return this.store.get(runIdOf(bug));
  }

  /** The bug's run stopped part way (killed, failed or paused), so the next start resumes it. */
  async unfinished(bug: string): Promise<boolean> {
    const r = await this.record(bug);
    return !!r && r.status !== "succeeded";
  }

  /**
   * Run the bug's workflow, or resume it from its last checkpoint: a step that
   * finished is not run again. A checkpoint is on disk after each step.
   */
  async run(bug: string, drain: AbortSignal): Promise<AgentWorkflowRunOutput> {
    const prev = await this.record(bug);
    let first = !prev;
    const input = { input: { bug }, drain };
    const runner = new AgentWorkflowRunner({
      runtime: new OmegaRuntime({ tools: this.registry() }),
      journal: false,
      durability: "sync",
      onCheckpoint: async (checkpoint, c) => {
        await this.store.appendCheckpoint({
          workflow: this.graph.workflow, input: { input: { bug } }, runId: runIdOf(bug), workflowId: c.workflowId, traceId: c.traceId,
          status: statusOf(checkpoint), startedAt: prev?.startedAt ?? new Date().toISOString(), endedAt: new Date().toISOString(),
          supersteps: checkpoint.superstep + 1, checkpoint, isFirst: first, metadata: { bug },
        });
        first = false;
      },
    });
    if (prev?.status === "succeeded") return prev.run;
    if (prev) return runner.resume(this.graph.workflow, input, { checkpoint: workflowRunCheckpoint(prev, "latest") });
    return runner.run(this.graph.workflow, input);
  }

  /** The step the bug's run will continue at, for the log. */
  async nextStep(bug: string): Promise<string | null> {
    const r = await this.record(bug);
    if (!r || r.status === "succeeded") return null;
    const c = workflowRunCheckpoint(r, "latest");
    return c.phase === "failed" ? c.scheduledNodeIds.filter((n) => !c.completedNodeIds.includes(n)).join(",") || null : c.nextNodeIds.join(",") || null;
  }

  private registry(): ToolRegistry {
    const registry = new ToolRegistry();
    for (const t of this.graph.tools) registry.register(t);
    return registry;
  }
}
