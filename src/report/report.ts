import type { LogRead } from "../log/runLog.ts";
import { bugsSection } from "./bugs.ts";
import { capSection, nightsSection, rulesSection } from "./counts.ts";
import { afterCloseSection, fixRatesSection } from "./fixes.ts";
import { notCheckedSection, rejectedSection } from "./gaps.ts";
import { processSection, runSection } from "./run.ts";
import { summarySection } from "./summary.ts";

const TITLE = ["# Night report", "", "Built from night/run-log.jsonl only.", ""];

/** night/REPORT.md from the log and nothing else: the same log always gives the same text. */
export function buildReport(log: LogRead): string {
  const e = log.entries;
  if (!e.length) {
    const cut = log.cutOff ? ` ${log.cutOff} cut-off line${log.cutOff === 1 ? " was" : "s were"} skipped.` : "";
    return [...TITLE, `The log has no entries.${cut}`, ""].join("\n");
  }
  return [
    ...TITLE, ...summarySection(e), ...runSection(e), ...processSection(e), ...nightsSection(e), ...rulesSection(e),
    ...bugsSection(e), ...afterCloseSection(e), ...fixRatesSection(e), ...capSection(e), ...rejectedSection(e), ...notCheckedSection(e, log.cutOff),
  ].join("\n");
}
