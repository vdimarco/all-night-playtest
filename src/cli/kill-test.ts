import { parseArgs } from "node:util";
import { killTest } from "../killtest/killTest.ts";

const USAGE = `usage: npm run kill-test [-- --real]
  start a short night on a copy of the game, kill -9 it during "fix", start it again
  with the same command, and check it continues at "fix" and commits once.
  --real uses the real Tirion as the Fixer instead of the stand-in (up to 15 minutes).`;

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { real: { type: "boolean" }, help: { type: "boolean" } } });
  if (values.help) {
    console.log(USAGE);
    return;
  }
  console.log(`Kill test with ${values.real ? "the real Tirion" : "the stand-in Fixer"}`);
  const r = await killTest({ real: !!values.real, print: (l) => console.log(l) });
  console.log("");
  console.log(`first process ${r.firstPid}, second process ${r.secondPid}, bug ${r.bug}`);
  console.log(`after the restart, ${r.bug}: ${r.stepsAfterRestart.join(" -> ")}`);
  console.log(`commits for ${r.bug} on the night's branch: ${r.commits}`);
  let ok = true;
  for (const [check, pass] of Object.entries(r.checks)) {
    console.log(`${pass ? "PASS" : "FAIL"}  ${check}`);
    ok &&= pass;
  }
  console.log(ok ? "kill test passed" : "kill test FAILED");
  process.exitCode = ok ? 0 : 1;
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
