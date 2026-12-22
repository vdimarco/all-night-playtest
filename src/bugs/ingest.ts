import { readFileSync } from "node:fs";
import { parseRecording } from "../record/recording.ts";
import { projectPath } from "../safety/paths.ts";
import type { Finding } from "../rules/types.ts";
import type { ScanTask } from "../scan/types.ts";
import type { Found } from "./queue.ts";
import type { Situation } from "./situation.ts";

/** One line of a scan's findings.jsonl. */
interface FindingsLine {
  recording: string;
  task: ScanTask;
  findings: Finding[];
  situations: Situation[];
}

/** Every finding in a scan's findings.jsonl, with what the queue needs from its recording. */
export function readFound(findingsFile: string): Found[] {
  const out: Found[] = [];
  const lines = readFileSync(findingsFile, "utf8").split("\n").filter((l) => l.trim() !== "");
  for (const text of lines) {
    const line = JSON.parse(text) as FindingsLine;
    const rec = parseRecording(readFileSync(projectPath(line.recording, "recording in findings"), "utf8"));
    line.findings.forEach((finding, k) => {
      const situation = line.situations[k];
      if (!situation) throw new Error(`${line.recording}: finding ${k} has no situation`);
      const { seed, night, style } = line.task;
      out.push({ recording: line.recording, finding, situation, gameCommit: rec.gameCommit, seed, night, style, steps: rec.steps });
    });
  }
  return out;
}
