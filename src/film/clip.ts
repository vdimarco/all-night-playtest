import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type LoadedGame, loadGame } from "../game/loader.ts";
import type { Recording } from "../record/recording.ts";
import type { Finding } from "../rules/types.ts";
import { type Drawing, type Launched, type PwBrowser, launchBrowser, openGamePage } from "./browser.ts";
import { type Captions, type FilmFacts, type FilmSource, type SideFact, captions } from "./captions.ts";
import { overlayHtml, renderCard, slowHtml, titleHtml } from "./cards.ts";
import { type ClipPlan, clipPlan, slowSpan } from "./clipPlan.ts";
import { FPS, clipArgs, runFfmpeg, titleArgs, videoSeconds } from "./ffmpeg.ts";
import { factsFromLog, logFilm } from "./filmLog.ts";
import { type Measured, measure, paddedRecording } from "./measure.ts";
import { type Tower, bugCamera, thingOf } from "./camera.ts";
import { type FilmView, SAVE_KEY } from "./pageControl.ts";
import type { Body } from "../world/frame.ts";
import { type HashCheck, mismatchText } from "./pageHash.ts";
import { recordSide } from "./side.ts";
import { type ExampleLine, chooseSource } from "./source.ts";
import { type GameServer, startGameServer } from "./vite.ts";
import { addWorktree, removeWorktree } from "./worktrees.ts";

export interface ClipJob {
  /** "B001", or a name for a recording that is not a bug. */
  name: string;
  recording: Recording;
  /** The bug's finding; when null the first finding on the old version is used. */
  want: Finding | null;
  before: string;
  after: string;
  /** The game repo: has both commits and node_modules. */
  gameDir: string;
  /** Where the clip and its cards go. */
  outDir: string;
  /** Scratch: worktrees, frames, vite caches. Emptied afterwards. */
  workDir: string;
  log: string;
  /** The page's fixed picture quality, ?q=. */
  quality: number;
  /** Longest the clip may take, s; then everything it started is stopped and removed. */
  maxSeconds: number;
  /** The file `recording` was read from. */
  recordingFile: string;
  /** Log examples of the same key that may show the bug more clearly; empty when not a bug. */
  examples: ExampleLine[];
  /** What the Fixer said it changed, from the log; bugs only. */
  fixer?: string;
}

export interface ClipOutcome {
  made: boolean;
  clip?: string;
  title?: string;
  seconds?: number;
  reason?: string;
  checks: HashCheck[];
  /** Which drew the clip: the GPU or SwiftShader, and the WebGL renderer name. */
  drawing?: Drawing;
  renderer?: string;
}

export const TITLE_SECONDS = 3;

interface Side {
  commit: string;
  game: LoadedGame;
  checkout: string;
}

/** One worktree per distinct commit. */
async function checkouts(job: ClipJob, held: Held): Promise<[Side, Side]> {
  const made = held.worktrees;
  const byCommit = new Map<string, Side>();
  for (const commit of [job.before, job.after]) {
    if (byCommit.has(commit)) continue;
    mustGoOn(held);
    const checkout = addWorktree(job.gameDir, job.workDir, `${job.name}-${commit.slice(0, 7)}`, commit);
    made.push(checkout);
    byCommit.set(commit, { commit, checkout, game: await loadGame(checkout) });
  }
  return [byCommit.get(job.before)!, byCommit.get(job.after)!];
}

interface Measurement {
  plan: ClipPlan;
  before: Measured;
  after: Measured;
  /** The film's camera and marks for the before and the after side: the same camera, spot and car on both. */
  views: [FilmView, FilmView];
}

/** The game's buildings with their heights, for the camera's line of sight. */
const towersOf = (game: LoadedGame, seed: number): Tower[] => game.module.generateCity(seed).buildings.map((b) => ({ rect: b.rect, height: b.height }));

/** Ring size round a body: a car's capsule or a person, with a little room, m. */
const ringRadius = (b: Body | null): number => (b ? b.radius + b.half + 0.8 : 3);

/**
 * The film's view, picture only. A bug of a car that is not the player's gets a still
 * camera behind and above that car, looking at the spot of the bug; a bug of the player
 * keeps the page's own camera. The thing is ringed from a second before the bug to the
 * end of the slow part, and on the before side of a jump a ghost ring shows where it was
 * one step earlier.
 */
function viewsOf(f: Finding, body: Body | null, plan: ClipPlan, towers: () => Tower[]): [FilmView, FilmView] {
  const thing = thingOf(f.who);
  const camera = thing.kind === "player" || !body ? null : bugCamera(f.position, body.heading, towers(), [body.pos]);
  const mark = { thing, radius: ringRadius(body), from: plan.markFrom, to: plan.markTo };
  const ghost = f.rule === "jump" ? { x: f.position.x, z: f.position.z, from: f.step, to: plan.markTo } : null;
  return [{ camera, mark, ghost }, { camera, mark, ghost: null }];
}

/** Headless first: where the bug is on the old version, then hashes at the check steps on both. */
function measureBoth(job: ClipJob, a: Side, b: Side): Measurement {
  const rec = paddedRecording(job.recording);
  const first = measure(rec, a.game, job.want);
  if (!first.finding) throw new Error(`the old version ${a.commit.slice(0, 7)} does not show the bug with these presses`);
  const steps = Math.min(first.steps, measure(rec, b.game, first.finding).steps);
  const plan = clipPlan(first.finding.step, steps, rec.dt, first.finding.rule === "jump");
  const before = measure(rec, a.game, first.finding, plan.checks);
  const after = measure(rec, b.game, first.finding, plan.checks);
  const views = viewsOf(first.finding, before.body, plan, () => towersOf(a.game, rec.seed));
  return { plan, before, after, views };
}

const sideFact = (commit: string, m: Measured): SideFact => ({
  commit,
  finding: m.finding ? { step: m.finding.step, time: m.finding.time, seconds: m.finding.seconds, detail: m.finding.detail } : null,
});

function factsOf(job: ClipJob, m: Measurement, source: FilmSource): FilmFacts {
  const f = m.before.finding!;
  const r = job.recording;
  return {
    name: job.name, seed: r.seed, night: r.night, style: r.style.name, rule: f.rule, who: f.who,
    before: sideFact(job.before, m.before), after: sideFact(job.after, m.after), slowFactor: m.plan.slowFactor,
    source, ...(job.fixer ? { fixer: job.fixer } : {}),
  };
}

const SOURCE_WORDS: Record<FilmSource, string> = {
  shrunk: "the fix's own shrunk recording",
  example: "a clearer example of the same bug from the log",
};

/** Both sides, frame by frame on the page's controlled clock. */
async function film(job: ClipJob, browser: PwBrowser, urls: [string, string], sides: [Side, Side], m: Measurement): Promise<HashCheck[][]> {
  const r = job.recording;
  const pagePlan = { saveKey: SAVE_KEY, night: r.night, jobIndex: r.jobIndex, dt: r.dt, inputs: paddedRecording(r).inputs };
  const out: HashCheck[][] = [];
  for (const [k, side] of sides.entries()) {
    const page = await openGamePage(browser, urls[k]!, { ...pagePlan, view: m.views[k === 0 ? 0 : 1] }, r.seed, job.quality);
    try {
      const headless = (k === 0 ? m.before : m.after).hashes;
      out.push(await recordSide({ page, plan: m.plan, mod: side.game.module, dt: r.dt, headless, framesDir: join(job.workDir, `${job.name}-frames-${k}`) }));
    } finally {
      await page.close();
    }
  }
  return out;
}

async function encode(job: ClipJob, browser: PwBrowser, caps: Captions, plan: ClipPlan): Promise<{ clip: string; title: string }> {
  mkdirSync(job.outDir, { recursive: true });
  const card = (n: string) => join(job.workDir, `${job.name}-${n}.png`);
  await renderCard(browser, overlayHtml(caps), card("overlay"), true);
  await renderCard(browser, slowHtml(caps), card("slow"), true);
  await renderCard(browser, titleHtml(caps), card("title"), false);
  const clip = join(job.outDir, `${job.name}-clip.mp4`);
  const title = join(job.outDir, `${job.name}-title.mp4`);
  const slow = slowSpan(plan, FPS);
  const frames = (k: number) => join(job.workDir, `${job.name}-frames-${k}`);
  await runFfmpeg(clipArgs({ beforeFrames: frames(0), afterFrames: frames(1), overlay: card("overlay"), slow: card("slow"), slowFrom: slow.from, slowTo: slow.to, out: clip }));
  await runFfmpeg(titleArgs(card("title"), TITLE_SECONDS, title));
  return { clip, title };
}

/** Everything a clip starts, so it can all be stopped and removed however the clip ends. */
interface Held {
  worktrees: string[];
  servers: GameServer[];
  browser: PwBrowser | null;
  /** Set when the clip is over: nothing new may be started. */
  stopped: boolean;
}

function mustGoOn(held: Held): void {
  if (held.stopped) throw new Error("the film was stopped");
}

/** Stop and remove everything held; safe to call twice. */
async function release(job: ClipJob, held: Held): Promise<void> {
  const browser = held.browser;
  held.browser = null;
  await browser?.close().catch(() => {});
  for (const s of held.servers.splice(0)) await s.stop();
  for (const w of held.worktrees.splice(0)) removeWorktree(job.gameDir, w);
  rmSync(job.workDir, { recursive: true, force: true });
}

/** Servers, browser, frames, hash check, then the clip; or the reason there is none. */
async function shootAndCut(job: ClipJob, sides: [Side, Side], m: Measurement, held: Held): Promise<ClipOutcome> {
  const nodeModules = join(job.gameDir, "node_modules");
  const byCheckout = new Map<string, string>();
  for (const s of sides) {
    if (byCheckout.has(s.checkout)) continue;
    mustGoOn(held);
    const srv = await startGameServer(s.checkout, nodeModules, join(job.workDir, `vite-cache-${s.commit.slice(0, 7)}`));
    held.servers.push(srv);
    byCheckout.set(s.checkout, srv.url);
  }
  const launched: Launched = await launchBrowser(nodeModules, join(job.workDir, "chromium"));
  if (held.stopped) await launched.browser.close();
  mustGoOn(held);
  held.browser = launched.browser;
  const drew = { drawing: launched.drawing, renderer: launched.renderer };
  const checks = await film(job, launched.browser, [byCheckout.get(sides[0].checkout)!, byCheckout.get(sides[1].checkout)!], sides, m);
  const reason = mismatchText("Before", checks[0]!) ?? mismatchText("After", checks[1]!);
  if (reason) return { made: false, reason, checks: checks.flat(), ...drew };
  const caps = captions(factsFromLog(job.log, job.name));
  const files = await encode(job, launched.browser, caps, m.plan);
  return { made: true, ...files, seconds: videoSeconds(files.clip), checks: checks.flat(), ...drew };
}

function logOutcome(job: ClipJob, o: ClipOutcome): void {
  const checks = o.checks.map((c) => ({ step: c.step, page: c.page, headless: c.headless }));
  const drew = { drawing: o.drawing, renderer: o.renderer };
  if (o.made) logFilm(job.log, job.name, "made", { clip: o.clip, title: o.title, seconds: o.seconds, hashesMatched: true, checks, ...drew });
  else logFilm(job.log, job.name, "not-made", { reason: o.reason, hashesMatched: false, checks, ...drew });
}

/** Measure, film and cut; the outcome is logged. */
async function work(job: ClipJob, held: Held): Promise<ClipOutcome> {
  const sides = await checkouts(job, held);
  const chosen = chooseSource(job.recording, job.want, job.examples, sides[0].game, sides[1].game);
  const filmed: ClipJob = { ...job, recording: chosen.recording, want: chosen.want, recordingFile: chosen.file ?? job.recordingFile };
  const m = measureBoth(filmed, ...sides);
  const which = { filmed: SOURCE_WORDS[chosen.source], recording: filmed.recordingFile };
  const view = { camera: m.views[0].camera, mark: m.views[0].mark };
  logFilm(job.log, job.name, "measured", { ...factsOf(filmed, m, chosen.source), ...which, plan: m.plan, view });
  const outcome = await shootAndCut(filmed, sides, m, held);
  logOutcome(job, outcome);
  return outcome;
}

/** Rejects after `seconds`; the returned function cancels the timer. */
function timeLimit(seconds: number): { expired: Promise<never>; cancel: () => void } {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_r, reject) => {
    timer = setTimeout(() => reject(new Error(`the film took longer than its limit of ${seconds} s and was stopped`)), seconds * 1000);
  });
  return { expired, cancel: () => clearTimeout(timer) };
}

/** Make one before/after clip. The measured facts and the result both go to the run log; it never throws. */
export async function makeClip(job: ClipJob): Promise<ClipOutcome> {
  const held: Held = { worktrees: [], servers: [], browser: null, stopped: false };
  const limit = timeLimit(job.maxSeconds);
  const running = work(job, held);
  running.catch(() => {}); // after the time limit its errors are expected
  try {
    return await Promise.race([running, limit.expired]);
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    logFilm(job.log, job.name, "failed", { reason });
    return { made: false, reason, checks: [] };
  } finally {
    limit.cancel();
    held.stopped = true;
    await release(job, held);
  }
}
