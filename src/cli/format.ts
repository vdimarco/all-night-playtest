import type { Finding } from "../rules/types.ts";

export function findingLine(f: Finding): string {
  return `${f.rule} at ${f.time.toFixed(2)} s (step ${f.step}) for ${f.seconds.toFixed(2)} s, ${f.who} at (${f.position.x}, ${f.position.z}): ${f.detail}`;
}

export function printFindings(findings: readonly Finding[]): void {
  if (!findings.length) console.log("no findings");
  for (const f of findings) console.log(`  ${findingLine(f)}`);
}
