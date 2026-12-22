export interface OpenJob {
  key: string;
  bug: string;
  rule: string;
  /** Times found. */
  count: number;
  /** It has a workflow run that stopped part way: finish it first. */
  unfinished: boolean;
}

/** More than this many Fixer runs for a rule wait while another rule with open jobs has had none. */
const RUNS_BEFORE_SHARING = 2;

/** A job may not start when its rule has had its share and another open rule has had no Fixer run. */
function blocked(job: OpenJob, open: readonly OpenJob[], runs: ReadonlyMap<string, number>): boolean {
  if ((runs.get(job.rule) ?? 0) < RUNS_BEFORE_SHARING) return false;
  return open.some((o) => o.rule !== job.rule && (runs.get(o.rule) ?? 0) === 0);
}

/**
 * The next job: an unfinished run first, then the most findings, then the lowest
 * bug number. No rule gets a third Fixer run while another rule with open jobs has had none.
 */
export function pickJob(open: readonly OpenJob[], runs: ReadonlyMap<string, number>): OpenJob | undefined {
  const ok = open.filter((j) => j.unfinished || !blocked(j, open, runs));
  return [...ok].sort((a, b) => Number(b.unfinished) - Number(a.unfinished) || b.count - a.count || (a.bug < b.bug ? -1 : 1))[0];
}
