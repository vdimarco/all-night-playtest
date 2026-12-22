import { parseArgs } from "node:util";
import { DEFAULT_SETTINGS_FILE } from "../night/settings.ts";
import { logCrash, runNight } from "../night/runNight.ts";
import { parseInteger } from "./args.ts";

const USAGE = `usage: npm run night -- --hours N [--workers N] [--settings ${DEFAULT_SETTINGS_FILE}]
  play nights in worker threads, queue what breaks, and fix bugs one at a time.
  The same command after a crash continues the same night. SIGTERM stops cleanly.
  Exit 0 after an orderly stop ("night stop" in the log); 1 after a crash ("night crashed"),
  so a service manager starts it again.`;

let settingsFile = DEFAULT_SETTINGS_FILE;

/** Log the crash, say it on stderr too, and exit non-zero. */
function crash(err: unknown): never {
  const log = logCrash(settingsFile, err);
  console.error(`night crashed: ${err instanceof Error ? err.message : String(err)}${log ? ` (logged in ${log})` : ""}`);
  process.exit(1);
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { hours: { type: "string" }, workers: { type: "string" }, settings: { type: "string" }, help: { type: "boolean" } } });
  if (values.help || values.hours === undefined) {
    console.error(USAGE);
    process.exit(2);
  }
  const hours = Number(values.hours);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 48) throw new Error("--hours must be a number above 0 and at most 48");
  settingsFile = values.settings ?? DEFAULT_SETTINGS_FILE;
  const stop = new AbortController();
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => stop.abort());
  const reason = await runNight({
    settingsFile,
    hours,
    ...(values.workers === undefined ? {} : { workers: parseInteger("workers", values.workers) }),
    stop: stop.signal,
  });
  console.log(`night stop: ${reason}`);
}

process.on("uncaughtException", crash);
process.on("unhandledRejection", crash);
main().then(() => process.exit(0), crash);
