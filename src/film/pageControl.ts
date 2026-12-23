import type { InputRun } from "../record/recording.ts";
import type { CameraPose, ThingRef } from "./camera.ts";

/** What the film draws differently from the page, picture only: the game state is not touched. */
export interface FilmView {
  /** The still camera, or null to keep the page's own camera, which follows the player. */
  camera: CameraPose | null;
  /** The thing that broke the rule, ringed on the ground from step `from` to `to`. */
  mark: { thing: ThingRef; radius: number; from: number; to: number } | null;
  /** Before side of a jump: a ghost ring where the thing was one step before the jump, from `from` to `to`, with a trail to it at `from`. */
  ghost: { x: number; z: number; from: number; to: number } | null;
}

/** What the page-control script needs to replay a recording in the real game page. */
export interface PagePlan {
  /** localStorage key of the saved campaign (SAVE_KEY in the game's main.ts). */
  saveKey: string;
  night: number;
  jobIndex: number;
  /** Step length, s. */
  dt: number;
  inputs: InputRun[];
  /** The film's camera and marks; none when absent. */
  view?: FilmView;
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
  /** tick(true), then the picture as a JPEG data URL with the film's marks drawn on it; null when no step was played. */
  shoot(): string | null;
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
  renderer: any;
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
    s.renderer = value.renderer ?? null;
    if (plan.view?.camera) wrapRenderer(s.renderer, plan.view.camera);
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

/** Put the film's still camera where the renderer set its own, just before it draws; the city and road are kept round the spot. */
function aimCamera(r: any, cam: CameraPose): void {
  const c = r.camera;
  c.position.set(cam.position.x, cam.position.y, cam.position.z);
  c.up.set(cam.up.x, cam.up.y, cam.up.z);
  c.lookAt(cam.target.x, cam.target.y, cam.target.z);
  if (c.fov !== cam.fov || c.far < 400) {
    c.fov = cam.fov;
    c.far = Math.max(c.far, 400);
    c.updateProjectionMatrix();
  }
  r.sky?.position.copy(c.position);
  if (typeof r.streamChunks === "function") r.streamChunks(cam.target.x, cam.target.z, Infinity);
  if (r.road) {
    const tile = 24; // the game's ROAD_TILE (render/world.ts): the road plane moves in steps of this, m
    r.road.position.x = Math.round(cam.target.x / tile) * tile;
    r.road.position.z = Math.round(cam.target.z / tile) * tile;
    r.reflector?.position.copy(r.road.position);
  }
}

/** Every draw of the renderer uses the film's camera; wrapped once. */
function wrapRenderer(r: any, cam: CameraPose): void {
  if (!r?.composer || r.__filmCamera) return;
  r.__filmCamera = true;
  const draw = r.composer.render.bind(r.composer);
  r.composer.render = (...args: unknown[]) => {
    aimCamera(r, cam);
    return draw(...args);
  };
}

/** A ground point on the canvas, through the camera the picture was drawn with; null when behind it. */
function project(cam: any, x: number, z: number, w: number, h: number): [number, number] | null {
  const v = cam.matrixWorldInverse.elements;
  const p = cam.projectionMatrix.elements;
  const y = 0.1;
  const ex = v[0] * x + v[4] * y + v[8] * z + v[12];
  const ey = v[1] * x + v[5] * y + v[9] * z + v[13];
  const ez = v[2] * x + v[6] * y + v[10] * z + v[14];
  const cw = p[3] * ex + p[7] * ey + p[11] * ez + p[15];
  if (cw <= 0.01) return null;
  const cx = (p[0] * ex + p[4] * ey + p[8] * ez + p[12]) / cw;
  const cy = (p[1] * ex + p[5] * ey + p[9] * ez + p[13]) / cw;
  return [((cx + 1) / 2) * w, ((1 - cy) / 2) * h];
}

/** A thin ring on the ground round (x, z). */
function ring(ctx: any, cam: any, x: number, z: number, radius: number, w: number, h: number): void {
  ctx.beginPath();
  let open = false;
  for (let k = 0; k <= 48; k++) {
    const a = (k / 48) * 2 * Math.PI;
    const q = project(cam, x + Math.cos(a) * radius, z + Math.sin(a) * radius, w, h);
    if (!q) open = false;
    else if (open) ctx.lineTo(q[0], q[1]);
    else {
      ctx.moveTo(q[0], q[1]);
      open = true;
    }
  }
  ctx.stroke();
}

/** The car (or the player) that broke the rule, as the page has it now; null when gone. */
function thingCar(g: any, t: ThingRef): any {
  if (t.kind === "player") return g.player;
  const list: any[] = t.kind === "traffic" ? g.traffic.cars : t.kind === "police" ? g.units : g.parked;
  const found = list.find((e: any) => e.id === t.id);
  return found ? found.car : null;
}

function inSpan(span: { from: number; to: number } | null, step: number): boolean {
  return !!span && step >= span.from && step <= span.to;
}

/** The ring round the thing, and on the before side of a jump a dashed ghost ring where it was a step before, with a trail. */
function drawMarks(ctx: any, cam: any, g: any, view: FilmView, step: number, w: number, h: number): void {
  ctx.lineWidth = Math.max(2, w / 320);
  const car = view.mark && inSpan(view.mark, step) ? thingCar(g, view.mark.thing) : null;
  const radius = view.mark ? view.mark.radius : 3;
  const gh = view.ghost;
  if (gh && inSpan(gh, step)) {
    ctx.strokeStyle = "rgba(255,110,200,0.95)";
    ctx.setLineDash([10, 8]);
    ring(ctx, cam, gh.x, gh.z, radius, w, h);
    const a = project(cam, gh.x, gh.z, w, h);
    const b = car ? project(cam, car.pos.x, car.pos.z, w, h) : null;
    if (step === gh.from && a && b) {
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  if (car) {
    ctx.strokeStyle = "#3cf2ff";
    ring(ctx, cam, car.pos.x, car.pos.z, radius, w, h);
  }
}

/** The game's canvas as a JPEG data URL, with the film's marks drawn over a copy when this step has any. */
function pictureOf(win: PageWindow, plan: PagePlan, s: PageState): string {
  const doc = (win as any).document;
  const canvas = doc.getElementById("view");
  const v = plan.view;
  const marked = !!v && !!s.game && !!s.renderer && (inSpan(v.mark, s.done) || inSpan(v.ghost, s.done));
  if (!marked) return canvas.toDataURL("image/jpeg", 0.92);
  const copy = doc.createElement("canvas");
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext("2d");
  ctx.drawImage(canvas, 0, 0);
  drawMarks(ctx, s.renderer.camera, s.game, v, s.done, copy.width, copy.height);
  return copy.toDataURL("image/jpeg", 0.92);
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
  const tick = (step: boolean): boolean => {
    const before = s.done;
    s.allow = step;
    s.now += frameMs;
    const due = s.queue;
    s.queue = [];
    for (const cb of due) cb(s.now);
    s.allow = false;
    return s.done > before;
  };
  return {
    tick,
    shoot: () => (tick(true) ? pictureOf(win, plan, s) : null),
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
  const s: PageState = { now: 0, queue: [], ids: 1, game: null, renderer: null, real: null, done: 0, run: 0, inRun: 0, allow: false, total };
  installClock(win, s);
  setNight(win, plan);
  watchGame(win, plan, s);
  win.__film = controlOf(win, plan, s);
}

/** Every function the page script holds, in the order they are written out. */
const PAGE_FUNCTIONS = [
  installClock, setNight, nextInput, advance, aimCamera, wrapRenderer, watchGame, project, ring, thingCar, inSpan, drawMarks, pictureOf, snapshotOf, controlOf, installPageControl,
];

/** The script text for page.addInitScript: the functions above, then installPageControl called with the plan. */
export function pageControlScript(plan: PagePlan): string {
  const source = PAGE_FUNCTIONS.map((f) => f.toString()).join("\n");
  return `(() => {\n${source}\ninstallPageControl(window, ${JSON.stringify(plan)});\n})();`;
}

/** Turns a snapshot back into numbers, NaN and Infinity included. */
export function parseSnapshot(text: string): unknown {
  return JSON.parse(text, (_k, v) => (v && typeof v === "object" && typeof v.$num === "string" ? Number(v.$num) : v));
}
