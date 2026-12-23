import type { InputRun } from "../record/recording.ts";

/** What the page-control script needs to replay a recording in the real game page. */
export interface PagePlan {
  /** localStorage key of the saved campaign (SAVE_KEY in the game's main.ts). */
  saveKey: string;
  night: number;
  jobIndex: number;
  /** Step length, s. */
  dt: number;
  inputs: InputRun[];
}

/** The game's main.ts saves the campaign under this key. */
export const SAVE_KEY = "night-shift-campaign-v1";

/** Just the parts of a browser window the script touches, so it can be tested in Node. */
export interface PageWindow {
  performance: { now(): number };
  requestAnimationFrame?: (cb: (t: number) => void) => number;
  cancelAnimationFrame?: (id: number) => void;
  localStorage?: { setItem(k: string, v: string): void };
  document?: { getElementById(id: string): { classList: { remove(c: string): void } } | null } | null;
  __film?: PageControl;
}

/** window.__film: how the film crew drives the page. */
export interface PageControl {
  /** One frame on the controlled clock; with `step`, exactly one saved input goes to game.step. Returns whether it did. */
  tick(step: boolean): boolean;
  /** Play `n` saved inputs at once, without drawing. Returns the steps played so far. */
  skip(n: number): number;
  /** The game state the hash is made of, as JSON; NaN and Infinity are kept as {"$num": "NaN"}. */
  snapshot(): string;
  status(): { ready: boolean; done: number; total: number; phase: string | null };
}

/** What the page-control functions share: the clock, the game once published, and the place in the inputs. */
interface PageState {
  now: number;
  queue: Array<(t: number) => void>;
  ids: number;
  game: any;
  real: any;
  done: number;
  run: number;
  inRun: number;
  allow: boolean;
  total: number;
}

/*
 * The functions below up to installPageControl are self-contained on purpose: each
 * is turned into source text for the browser, and they call only one another.
 */

/** Own performance.now and requestAnimationFrame: time moves only when the film crew ticks. */
function installClock(win: PageWindow, s: PageState): void {
  Object.defineProperty(win.performance, "now", { configurable: true, value: () => s.now });
  win.requestAnimationFrame = (cb) => {
    s.queue.push(cb);
    return s.ids++;
  };
  win.cancelAnimationFrame = () => {};
}

/** The campaign starts on the recording's night. */
function setNight(win: PageWindow, plan: PagePlan): void {
  try {
    win.localStorage?.setItem(plan.saveKey, JSON.stringify({ night: plan.night }));
  } catch {
    /* no storage: the page starts on night 1 and the hash check will say so */
  }
}

/** The next saved input, moving the place in the run-length list on. */
function nextInput(plan: PagePlan, s: PageState): { throttle: number; steer: number; handbrake: boolean; swap: boolean; exit: boolean } {
  const r = plan.inputs[s.run]!;
  if (++s.inRun >= r[0]) {
    s.run++;
    s.inRun = 0;
  }
  return { throttle: r[1], steer: r[2], handbrake: r[3] === 1, swap: r[4] === 1, exit: r[5] === 1 };
}

/** Play one saved input with the game's own step; at the briefing the recording's job is taken first. */
function advance(win: PageWindow, plan: PagePlan, s: PageState): boolean {
  if (!s.game || s.done >= s.total) return false;
  if (s.game.phase === "briefing") {
    s.game.selectJob(s.game.jobs[plan.jobIndex].id);
    win.document?.getElementById("briefing")?.classList.remove("show");
  }
  s.real(plan.dt, nextInput(plan, s));
  s.done++;
  return true;
}

/** When the page publishes window.__nightShift, its game.step plays a saved input only when allowed. */
function watchGame(win: PageWindow, plan: PagePlan, s: PageState): void {
  const take = (value: any) => {
    s.game = value.game;
    s.real = value.game.step.bind(value.game);
    value.game.step = () => {
      if (!s.allow) return;
      s.allow = false;
      advance(win, plan, s);
    };
    value.game.pedestrianHit = () => {};
  };
  let shared: unknown;
  Object.defineProperty(win, "__nightShift", {
    configurable: true,
    get: () => shared,
    set: (v: any) => {
      shared = v;
      if (v?.game && v.game !== s.game) take(v);
    },
  });
}

/** The game state the hash is made of, as JSON, with NaN and Infinity kept. */
function snapshotOf(g: any): string {
  const car = (c: any) => ({ pos: { x: c.pos.x, z: c.pos.z }, vel: { x: c.vel.x, z: c.vel.z }, heading: c.heading, damage: c.damage });
  const state = {
    player: car(g.player),
    onFoot: g.onFoot,
    parked: g.parked.map((p: any) => ({ id: p.id, car: car(p.car) })),
    units: g.units.map((u: any) => ({ id: u.id, mode: u.mode, car: car(u.car), driver: { goal: u.driver.goal ? { x: u.driver.goal.x, z: u.driver.goal.z } : null } })),
    traffic: { cars: g.traffic.cars.map((t: any) => ({ id: t.id, braking: t.braking, stunned: t.stunned, car: car(t.car) })) },
    roadblocks: [],
    phase: g.phase,
    over: g.over,
    time: g.time,
    heat: g.heat,
    budget: g.budget,
    ...{ robTimer: g.robTimer, bustTimer: g.bustTimer, unseenFor: g.unseenFor, spottedFor: g.spottedFor, witnessFor: g.witnessFor },
  };
  return JSON.stringify(state, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? { $num: String(v) } : v));
}

/** window.__film. A frame is a touch longer than a step, so the page's accumulator always reaches one step; extra calls are dropped. */
function controlOf(win: PageWindow, plan: PagePlan, s: PageState): PageControl {
  const frameMs = plan.dt * 1000 * 1.0001;
  return {
    tick(step) {
      const before = s.done;
      s.allow = step;
      s.now += frameMs;
      const due = s.queue;
      s.queue = [];
      for (const cb of due) cb(s.now);
      s.allow = false;
      return s.done > before;
    },
    skip(n) {
      for (let k = 0; k < n && advance(win, plan, s); k++) s.game.events.length = 0; // the page empties it each frame too
      return s.done;
    },
    snapshot: () => snapshotOf(s.game),
    status: () => ({ ready: !!s.game, done: s.done, total: s.total, phase: s.game ? s.game.phase : null }),
  };
}

/**
 * Installed before the page's own scripts run. It owns requestAnimationFrame and
 * performance.now, sets the campaign's night in localStorage, and when the page
 * publishes window.__nightShift it wraps game.step so that each allowed call
 * plays the next saved input and every other call does nothing. The renderer's
 * own pedestrians call game.pedestrianHit, which headless runs never do, so that
 * becomes a no-op.
 */
export function installPageControl(win: PageWindow, plan: PagePlan): void {
  const total = plan.inputs.reduce((sum, run) => sum + run[0], 0);
  const s: PageState = { now: 0, queue: [], ids: 1, game: null, real: null, done: 0, run: 0, inRun: 0, allow: false, total };
  installClock(win, s);
  setNight(win, plan);
  watchGame(win, plan, s);
  win.__film = controlOf(win, plan, s);
}

/** Every function the page script holds, in the order they are written out. */
const PAGE_FUNCTIONS = [installClock, setNight, nextInput, advance, watchGame, snapshotOf, controlOf, installPageControl];

/** The script text for page.addInitScript: the functions above, then installPageControl called with the plan. */
export function pageControlScript(plan: PagePlan): string {
  const source = PAGE_FUNCTIONS.map((f) => f.toString()).join("\n");
  return `(() => {\n${source}\ninstallPageControl(window, ${JSON.stringify(plan)});\n})();`;
}

/** Turns a snapshot back into numbers, NaN and Infinity included. */
export function parseSnapshot(text: string): unknown {
  return JSON.parse(text, (_k, v) => (v && typeof v === "object" && typeof v.$num === "string" ? Number(v.$num) : v));
}
