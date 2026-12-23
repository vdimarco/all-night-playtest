import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_CACHE, loadGame } from "../src/game/loader.ts";
import { MATHS_VERSION, NIGHT_MATHS, withNightMaths } from "../src/game/math.ts";
import { measure } from "../src/film/measure.ts";
import { SAVE_KEY, pageControlScript } from "../src/film/pageControl.ts";
import { snapshotHash } from "../src/film/pageHash.ts";
import { playNight } from "../src/run/night.ts";
import { styleByName } from "../src/players/settings.ts";
import { PROJECT_ROOT } from "../src/safety/paths.ts";

const f64 = new Float64Array(1);
const u64 = new BigUint64Array(f64.buffer);
const bits = (x: number): string => {
  f64[0] = x;
  return u64[0]!.toString(16).padStart(16, "0");
};

/** Written down once from src/game/math.ts; any engine must give exactly these. */
const FIXED: Array<[keyof typeof NIGHT_MATHS, number[], string]> = [
  ["sin", [0.5], "3fdeaee8744b05f0"],
  ["sin", [3], "3fc210386db6d55b"],
  ["sin", [1000000], "bfd6664b2568d867"],
  ["sin", [1e300], "bfea2c16b010e385"],
  ["cos", [0.5], "3fec1528065b7d50"],
  ["cos", [-2.7], "bfecee28b36603a6"],
  ["cos", [1e22], "3fe0be2cef01c8f4"],
  ["tan", [1.2], "400493c43acb164d"],
  ["atan", [0.3], "3fd2a73a661eaf06"],
  ["atan", [-7], "bff6dcc57bb565fd"],
  ["atan2", [3, -4], "4003fc176b7a8560"],
  ["atan2", [-0.1, 0.2], "bfddac670561bb4f"],
  ["asin", [0.7], "3fe8d00e692afd95"],
  ["acos", [-0.3], "3ffe0200bbc96ad8"],
  ["exp", [2.5], "40285d6fd931e0bb"],
  ["exp", [-0.01], "3fefae7cfd2b9cfe"],
  ["log", [10], "40026bb1bbb55516"],
  ["log", [0.001], "c01ba18a998fffa0"],
  ["hypot", [3, 4], "4014000000000000"],
  ["hypot", [1.1, 2.2], "4003ad69f7f3f386"],
];

const call = (name: keyof typeof NIGHT_MATHS, args: number[]): number => (NIGHT_MATHS[name] as (...a: number[]) => number)(...args);

test("maths: a fixed list of inputs gives fixed output bits", () => {
  for (const [name, args, want] of FIXED) assert.equal(bits(call(name, args)), want, `${name}(${args.join(", ")})`);
});

/** Distance in units in the last place. */
function ulps(a: number, b: number): number {
  const ord = (x: number) => {
    f64[0] = x;
    const v = BigInt.asIntN(64, u64[0]!);
    return v < 0n ? -(v & 0x7fffffffffffffffn) : v;
  };
  return Math.abs(Number(ord(a) - ord(b)));
}

test("maths: within 1 ulp of the built-in functions, special values the same", () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const gen: Record<keyof typeof NIGHT_MATHS, () => number[]> = {
    sin: () => [(rnd() - 0.5) * 2000], cos: () => [(rnd() - 0.5) * 2000], tan: () => [(rnd() - 0.5) * 20],
    atan: () => [(rnd() - 0.5) * 50], atan2: () => [(rnd() - 0.5) * 400, (rnd() - 0.5) * 400],
    asin: () => [rnd() * 2 - 1], acos: () => [rnd() * 2 - 1], exp: () => [(rnd() - 0.5) * 60], log: () => [rnd() * 1000],
    hypot: () => [(rnd() - 0.5) * 400, (rnd() - 0.5) * 400],
  };
  for (const [name, g] of Object.entries(gen) as Array<[keyof typeof NIGHT_MATHS, () => number[]]>) {
    const limit = name === "hypot" ? 2 : 1; // hypot is a plain sqrt of the sum of squares
    for (let k = 0; k < 20_000; k++) {
      const a = g();
      assert.ok(ulps(call(name, a), (Math[name] as (...x: number[]) => number)(...a)) <= limit, `${name}(${a.join(", ")})`);
    }
  }
  for (const x of [0, -0, Infinity, -Infinity, NaN]) {
    for (const name of ["sin", "cos", "tan", "atan", "exp", "log"] as const) assert.ok(Object.is(call(name, [x]), Math[name](x)), `${name}(${x})`);
  }
  assert.ok(Object.is(NIGHT_MATHS.atan2(-0, -1), -Math.PI));
  assert.equal(NIGHT_MATHS.hypot(Infinity, NaN), Infinity);
});

test("maths: the game's Math inherits the rest, and our own global Math is untouched", () => {
  const m = withNightMaths(Math);
  assert.equal(m.sin, NIGHT_MATHS.sin);
  assert.equal(m.sqrt, Math.sqrt);
  assert.equal(m.PI, Math.PI);
  assert.match(String(Math.sin), /native code/);
  assert.equal(MATHS_VERSION, "fdlibm-1");
});

// --- The same final hash headless and in headless Chromium. ---

const GAME = join(PROJECT_ROOT, "night/game");
const NODE_MODULES = join(GAME, "node_modules");
const noChromium = !existsSync("/usr/bin/chromium") || !existsSync(join(NODE_MODULES, "playwright")) || !existsSync(join(GAME, "src/sim/game.ts"));

test("same maths: seed 4, night 1, on-foot gives the same final hash headless and in headless Chromium", { skip: noChromium && "Chromium or the game is missing", timeout: 600_000 }, async () => {
  const { launchBrowser, pageMathsScript } = await import("../src/film/browser.ts");
  const game = await loadGame(GAME);
  const rec = playNight(game, { seed: 4, night: 1, style: styleByName("on-foot") }).recording;
  const headless = measure(rec, game, null, [rec.steps]).hashes.get(rec.steps);
  assert.ok(headless);

  const base = join(PROJECT_ROOT, "night/.tmp");
  mkdirSync(base, { recursive: true });
  const { browser } = await launchBrowser(NODE_MODULES, join(mkdtempSync(join(base, "maths-")), "chromium"));
  try {
    const page = (await browser.newPage({ viewport: { width: 64, height: 64 }, deviceScaleFactor: 1 })) as unknown as {
      addInitScript(s: { content: string }): Promise<void>;
      goto(url: string): Promise<unknown>;
      evaluate<T>(fn: (a: never) => T | Promise<T>, arg: unknown): Promise<T>;
    };
    await page.addInitScript({ content: await pageMathsScript() });
    await page.addInitScript({ content: pageControlScript({ saveKey: SAVE_KEY, night: rec.night, jobIndex: rec.jobIndex, dt: rec.dt, inputs: rec.inputs }) });
    await page.goto("about:blank");
    // The page's global Math now gives the fixed bits too.
    const pageBits = await page.evaluate((cases: Array<[string, number[]]>) => {
      const v = new Float64Array(1), u = new BigUint64Array(v.buffer);
      return cases.map(([n, a]) => ((v[0] = (Math as unknown as Record<string, (...x: number[]) => number>)[n]!(...a)), u[0]!.toString(16).padStart(16, "0")));
    }, FIXED.map(([n, a]) => [n, a]));
    assert.deepEqual(pageBits, FIXED.map((c) => c[2]));
    // The same game bundle the headless run used, played by the page-control script.
    const code = readFileSync(join(DEFAULT_CACHE, `game-${game.contentHash}.mjs`), "utf8");
    const snapshot = await page.evaluate(async (a: { code: string; seed: number; night: number; steps: number }) => {
      const url = URL.createObjectURL(new Blob([a.code], { type: "text/javascript" }));
      const mod = await import(url);
      const campaign = mod.newCampaign();
      campaign.night = a.night;
      const w = globalThis as unknown as { __nightShift: unknown; __film: { skip(n: number): number; snapshot(): string } };
      w.__nightShift = { game: new mod.Game(mod.generateCity(a.seed), campaign) };
      w.__film.skip(a.steps);
      return w.__film.snapshot();
    }, { code, seed: rec.seed, night: rec.night, steps: rec.steps });
    assert.equal(snapshotHash(game.module, snapshot, rec.steps, rec.dt), headless);
  } finally {
    await browser.close();
  }
});
