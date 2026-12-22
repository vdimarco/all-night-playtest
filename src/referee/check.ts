import { type ModelProvider, runAgent } from "@future-agi/omega-core";
import { oneLine } from "../night/fixer.ts";
import { agentErrorText } from "./claudeProvider.ts";

/**
 * One tiny real call, the way the Referee and the Coach make theirs (runAgent, no
 * tools): "ok" when the model answered, else the error in claude's own words.
 */
export async function agentsCheck(provider: ModelProvider): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await runAgent({ name: "Check", instructions: "Answer with the one word ok.", model: provider.id, tools: [] }, "Are you there?", { providers: [provider] });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: oneLine(agentErrorText(e)) || "the call failed" };
  }
}
