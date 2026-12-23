import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { threadId } from "node:worker_threads";
import { build } from "esbuild";
import { rebuilt } from "../safety/fresh.ts";
import { projectPath } from "../safety/paths.ts";
import { COMMIT_RE, programPath } from "../safety/programs.ts";
import { byCodeUnit } from "../util/order.ts";
import { MATHS_VERSION } from "./math.ts";
import type { GameModule } from "./types.ts";

/** The folders of a game checkout that the headless simulation needs. */
const SIM_DIRS = ["src/sim", "src/city", "src/core"];

/** What the bundle exports, taken from the game's own modules. */
const ENTRY = `
export { generateCity } from "./src/city/city";
export { Game, newCampaign, PERSON_RADIUS, EXIT_SPEED, ENTER_RANGE } from "./src/sim/game";
export { Driver } from "./src/sim/driver";
export { PLAYER_CAR } from "./src/sim/car";
`;

export interface LoadedGame {
  module: GameModule;
  /** Folder of the checkout, absolute. */
  checkout: string;
  /** Commit of the checkout, or "unknown" when it is not a git folder. */
  commit: string;
  /** Hash of the simulation sources the bundle was built from. */
  contentHash: string;
}

export const DEFAULT_CACHE = resolve(import.meta.dirname, "../../night/.cache/bundles");

let mathsCode: Promise<string> | null = null;

/**
 * src/game/math.ts as a plain script that defines `__nightMaths` and changes nothing
 * global. The game bundle and the filmed page both get the functions from it.
 */
export function mathsScript(): Promise<string> {
  mathsCode ??= build({
    entryPoints: [join(import.meta.dirname, "math.ts")],
    bundle: true, format: "iife", globalName: "__nightMaths", platform: "neutral", target: "es2022", write: false, logLevel: "silent",
  }).then((r) => r.outputFiles[0]!.text);
  return mathsCode;
}

/** Put first in the game bundle: its module scope gets a Math with the same-everywhere functions; the global Math is untouched. */
export const mathsBanner = async (): Promise<string> =>
  `const Math = (() => {\n${await mathsScript()}\nreturn __nightMaths.withNightMaths(globalThis.Math);\n})();\n`;

async function listSources(checkout: string): Promise<string[]> {
  const files: string[] = [];
  for (const dir of SIM_DIRS) {
    const entries = await readdir(join(checkout, dir), { recursive: true });
    for (const e of entries) if (e.endsWith(".ts")) files.push(join(dir, e));
  }
  return files.sort(byCodeUnit);
}

/** A hash of every simulation source file, name and content, and of the maths, so a change to either gets a new bundle. */
export async function contentHash(checkout: string): Promise<string> {
  const h = createHash("sha256");
  h.update(`maths ${MATHS_VERSION}\0`).update(await mathsScript()).update("\0");
  for (const f of await listSources(checkout)) {
    h.update(f).update("\0").update(await readFile(join(checkout, f))).update("\0");
  }
  return h.digest("hex").slice(0, 20);
}

/** The checkout's commit, short; "unknown" when it is not a git folder. Git is started by absolute path. */
export function gameCommit(checkout: string): string {
  try {
    const dir = projectPath(checkout, "game folder");
    const out = execFileSync(programPath("git"), ["-C", dir, "rev-parse", "--short=7", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return rebuilt(out, COMMIT_RE, "0123456789abcdef") ?? "unknown";
  } catch {
    return "unknown";
  }
}

async function bundle(checkout: string, outFile: string): Promise<void> {
  const result = await build({
    stdin: { contents: ENTRY, resolveDir: checkout, sourcefile: "night-playtest-entry.ts", loader: "ts" },
    banner: { js: await mathsBanner() },
    bundle: true,
    format: "esm",
    platform: "neutral",
    write: false,
    logLevel: "silent",
  });
  const code = result.outputFiles[0]?.text;
  if (!code) throw new Error(`esbuild gave no output for ${checkout}`);
  // Write then rename, so a reader never sees half a file.
  const tmp = `${outFile}.${process.pid}-${threadId}.tmp`; // worker threads share the pid
  await writeFile(tmp, code);
  await rename(tmp, outFile);
}

/** Bundle (or reuse) a game checkout's simulation and import it. */
export async function loadGame(checkout: string, cacheDir: string = DEFAULT_CACHE): Promise<LoadedGame> {
  const dir = projectPath(checkout, "game folder");
  if (!existsSync(join(dir, "src/sim/game.ts"))) throw new Error(`no game checkout at ${dir} (src/sim/game.ts is missing)`);
  const hash = await contentHash(dir);
  await mkdir(cacheDir, { recursive: true });
  const outFile = join(cacheDir, `game-${hash}.mjs`);
  if (!existsSync(outFile)) await bundle(dir, outFile);
  const module = (await import(pathToFileURL(outFile).href)) as GameModule;
  return { module, checkout: dir, commit: gameCommit(dir), contentHash: hash };
}
