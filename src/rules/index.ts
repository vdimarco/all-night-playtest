import type { Frame } from "../world/frame.ts";
import { endlessNightRule } from "./endlessNight.ts";
import { insideBuildingRule } from "./insideBuilding.ts";
import { jumpRule } from "./jump.ts";
import { notANumberRule } from "./notANumber.ts";
import { overlapRule } from "./overlap.ts";
import { stuckRule } from "./stuck.ts";
import type { Finding, Rule } from "./types.ts";

export type { Finding, Rule, RuleName } from "./types.ts";
export { RULE_NAMES } from "./types.ts";

/** Every world rule, fresh for one run. */
export function allRules(trying: boolean): Rule[] {
  return [insideBuildingRule(), jumpRule(), overlapRule(), stuckRule(), endlessNightRule(trying), notANumberRule()];
}

/** Runs all rules on each frame and keeps their findings in order. */
export class RuleBook {
  readonly findings: Finding[] = [];
  private readonly rules: Rule[];

  constructor(rules: Rule[]) {
    this.rules = rules;
  }

  check(frame: Frame): void {
    for (const r of this.rules) this.findings.push(...r.check(frame));
  }

  finish(frame: Frame): Finding[] {
    for (const r of this.rules) this.findings.push(...r.finish(frame));
    return this.findings;
  }
}
