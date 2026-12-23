import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { mathsScript } from "../game/loader.ts";
import { programPath } from "../safety/programs.ts";
import { type PagePlan, pageControlScript } from "./pageControl.ts";

/** The few Playwright calls the film uses, typed by shape: Playwright is the game's dependency, not ours. */
export interface PwPage {
  addInitScript(script: { content: string }): Promise<void>;
  goto(url: string, o?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
  evaluate(expression: string): Promise<unknown>;
  waitForFunction(expression: string, arg?: unknown, o?: { timeout?: number }): Promise<unknown>;
  setContent(html: string): Promise<void>;
  screenshot(o: { path?: string; type: "png" | "jpeg"; quality?: number; omitBackground?: boolean }): Promise<Buffer>;
  on(event: "pageerror", cb: (e: Error) => void): void;
  close(): Promise<void>;
}

export interface PwBrowser {
  newPage(o: { viewport: { width: number; height: number }; deviceScaleFactor: number }): Promise<PwPage>;
  close(): Promise<void>;
}

/** Chromium, ffmpeg and ffprobe come from the fixed system folders, never PATH. */
export const toolPath = (name: "chromium" | "ffmpeg" | "ffprobe"): string => programPath(name);

/** Whether this machine can film: Chromium and ffmpeg are there, and the game's node_modules has Playwright and vite. */
export function filmToolsMissing(nodeModules: string): string | null {
  for (const t of ["chromium", "ffmpeg"] as const) {
    try {
      toolPath(t);
    } catch {
      return `${t} is not installed`;
    }
  }
  for (const m of ["playwright", "vite"]) if (!existsSync(join(nodeModules, m, "package.json"))) return `${join(nodeModules, m)} is missing`;
  return null;
}

/** One renderer process and one raster thread keep the browser's CPU use small. */
const COMMON_ARGS = ["--renderer-process-limit=1", "--num-raster-threads=1", "--mute-audio", "--disable-background-timer-throttling", "--disable-crash-reporter"];

/** First choice: the machine's GPU through EGL. */
export const GPU_ARGS = ["--use-angle=gl-egl", "--ignore-gpu-blocklist", ...COMMON_ARGS];

/** Fallback: software WebGL (SwiftShader) draws the three.js scene correctly, slowly, with no GPU. */
export const SOFTWARE_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", ...COMMON_ARGS];

export type Drawing = "gpu" | "software";

export interface Launched {
  browser: PwBrowser;
  drawing: Drawing;
  /** The WebGL renderer name the page reported. */
  renderer: string;
}

const SOFTWARE_WORDS = ["swiftshader", "llvmpipe", "softpipe", "software", "basic render"] as const;

/** A WebGL renderer name that means drawing on the CPU. */
export function isSoftwareRenderer(name: string): boolean {
  const lower = name.toLowerCase();
  return lower === "" || SOFTWARE_WORDS.some((w) => lower.includes(w));
}

const RENDERER_SCRIPT = `(() => {
  const gl = document.createElement("canvas").getContext("webgl2") || document.createElement("canvas").getContext("webgl");
  if (!gl) return "";
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  return String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || "");
})()`;

/** The WebGL renderer name of a fresh page; "" when there is no WebGL. */
export async function webglRenderer(browser: PwBrowser): Promise<string> {
  const page = await browser.newPage({ viewport: { width: 64, height: 64 }, deviceScaleFactor: 1 });
  try {
    return String(await page.evaluate(RENDERER_SCRIPT));
  } finally {
    await page.close();
  }
}

type Chromium = { launch(o: object): Promise<PwBrowser> };

/** Chromium's own settings and caches go to `profileDir`, never the home folder. */
function start(chromium: Chromium, args: string[], profileDir: string): Promise<PwBrowser> {
  const env = { ...process.env, XDG_CONFIG_HOME: join(profileDir, "config"), XDG_CACHE_HOME: join(profileDir, "cache") };
  return chromium.launch({ executablePath: toolPath("chromium"), headless: true, args, env });
}

/** The GPU when the page gets a hardware WebGL renderer, else SwiftShader. */
export async function launchBrowser(nodeModules: string, profileDir: string): Promise<Launched> {
  const require = createRequire(join(dirname(nodeModules), "package.json"));
  const { chromium } = require("playwright") as { chromium: Chromium };
  const gpu = await start(chromium, GPU_ARGS, profileDir);
  const name = await webglRenderer(gpu).catch(() => "");
  if (!isSoftwareRenderer(name)) return { browser: gpu, drawing: "gpu", renderer: name };
  await gpu.close();
  const soft = await start(chromium, SOFTWARE_ARGS, profileDir);
  return { browser: soft, drawing: "software", renderer: await webglRenderer(soft).catch(() => "") };
}

export const SIDE = { width: 960, height: 1080 } as const;

/** Gives the page's global Math the same-everywhere functions of src/game/math.ts, before its scripts run. */
export async function pageMathsScript(): Promise<string> {
  return `(() => {\n${await mathsScript()}\nObject.assign(Math, __nightMaths.NIGHT_MATHS);\n})();`;
}

/** The real game page with the page-control script in place, waiting for the game to be taken over. */
export async function openGamePage(browser: PwBrowser, url: string, plan: PagePlan, seed: number, quality: number): Promise<PwPage> {
  const page = await browser.newPage({ viewport: { ...SIDE }, deviceScaleFactor: 1 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript({ content: await pageMathsScript() });
  await page.addInitScript({ content: pageControlScript(plan) });
  await page.goto(`${url}?seed=${seed}&q=${quality}`, { waitUntil: "load", timeout: 120_000 });
  try {
    await page.waitForFunction("window.__film && window.__film.status().ready", undefined, { timeout: 120_000 });
  } catch (e) {
    throw new Error(`the game page did not start${errors.length ? `: ${errors.join("; ")}` : ""} (${String(e)})`);
  }
  return page;
}
