import { parseArgs } from "node:util";
import { DEFAULT_SETTINGS_FILE } from "../night/settings.ts";
import { runNight } from "../night/runNight.ts";
import { parseInteger } from "./args.ts";

const USAGE = `usage: npm run night -- --hours N [--workers N] [--settings ${DEFAULT_SETTINGS_FILE}]
  play nights in worker threads, queue what breaks, and fix bugs one at a time.
  The same command after a crash continues the same night. SIGTERM stops cleanly.`;

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { hours: { type: "string" }, workers: { type: "string" }, settings: { type: "string" }, help: { type: "boolean" } } });
  if (values.help || values.hours === undefined) throw new Error(USAGE);
  const hours = Number(values.hours);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 48) throw new Error("--hours must be a number above 0 and at most 48");
  const stop = new AbortController();
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => stop.abort());
  await runNight({
    settingsFile: values.settings ?? DEFAULT_SETTINGS_FILE,
    hours,
    ...(values.workers === undefined ? {} : { workers: parseInteger("workers", values.workers) }),
    stop: stop.signal,
  });
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
