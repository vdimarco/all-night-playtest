import { parseArgs } from "node:util";
import { runFiles } from "../night/files.ts";
import { providerOf } from "../night/runNight.ts";
import { DEFAULT_SETTINGS_FILE, loadSettings } from "../night/settings.ts";
import { agentsCheck } from "../referee/check.ts";
import { projectPath } from "../safety/paths.ts";
import { runMain } from "./args.ts";

/** npm run agents-check: one tiny real call to the Referee's model, before a night. Prints ok or the error. */
runMain(async () => {
  const { values } = parseArgs({ options: { settings: { type: "string" } } });
  const settings = loadSettings(values.settings ?? DEFAULT_SETTINGS_FILE);
  const files = runFiles(projectPath(settings.runDir, "run folder"));
  const r = await agentsCheck(providerOf(settings, files));
  if (r.ok) console.log("ok");
  else {
    console.error(`${settings.crew.agentModel}: ${r.error}`);
    process.exitCode = 1;
  }
});
