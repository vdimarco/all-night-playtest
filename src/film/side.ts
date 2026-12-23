import { linkSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GameModule } from "../game/types.ts";
import type { PwPage } from "./browser.ts";
import { type ClipPlan, repeatsOf } from "./clipPlan.ts";
import { type HashCheck, snapshotHash } from "./pageHash.ts";

export interface SideJob {
  page: PwPage;
  plan: ClipPlan;
  mod: GameModule;
  dt: number;
  /** Hashes from the headless replay, by step. */
  headless: Map<number, string>;
  framesDir: string;
}

/** Frames drawn with the game paused before the clip, so the camera has reached the player. */
export const SETTLE_FRAMES = 90;

const frameFile = (dir: string, k: number): string => join(dir, `${String(k).padStart(5, "0")}.jpg`);

async function check(job: SideJob, step: number): Promise<HashCheck> {
  const text = (await job.page.evaluate("window.__film.snapshot()")) as string;
  return { step, page: snapshotHash(job.mod, text, step, job.dt), headless: job.headless.get(step) ?? "missing" };
}

/** Play up to just before the clip without drawing, comparing hashes on the way. */
async function runUp(job: SideJob): Promise<HashCheck[]> {
  const out: HashCheck[] = [];
  const stops = [...job.plan.checks.filter((s) => s < job.plan.start), job.plan.start - 1];
  for (const stop of stops) {
    const done = (await job.page.evaluate(`window.__film.skip(${stop} - window.__film.status().done)`)) as number;
    if (done !== stop) throw new Error(`the page played ${done} steps, not ${stop}`);
    if (job.plan.checks.includes(stop)) out.push(await check(job, stop));
  }
  for (let k = 0; k < SETTLE_FRAMES; k++) await job.page.evaluate("window.__film.tick(false)");
  return out;
}

/**
 * Play one step and read the game's canvas in the same call, before the drawing buffer is
 * cleared. Headless page screenshots wait for a compositor frame that the controlled clock
 * never gives, so the canvas itself is the picture.
 */
export const SHOOT_SCRIPT = "window.__film.tick(true) ? document.getElementById('view').toDataURL('image/jpeg', 0.92) : null";

/** The JPEG bytes of a data URL from toDataURL. */
export function jpegOf(url: unknown): Buffer | null {
  if (typeof url !== "string" || !url.startsWith(JPEG_URL_HEAD) || url.length === JPEG_URL_HEAD.length) return null;
  return Buffer.from(url.slice(JPEG_URL_HEAD.length), "base64");
}

const JPEG_URL_HEAD = "data:image/jpeg;base64,";

/** One step on the controlled clock, drawn and saved as one or more film frames. */
async function shoot(job: SideJob, step: number, next: number): Promise<number> {
  const jpeg = jpegOf(await job.page.evaluate(SHOOT_SCRIPT));
  if (!jpeg) throw new Error(`the page did not play and draw step ${step}`);
  const first = frameFile(job.framesDir, next);
  writeFileSync(first, jpeg);
  const n = repeatsOf(job.plan, step);
  for (let k = 1; k < n; k++) linkSync(first, frameFile(job.framesDir, next + k));
  return next + n;
}

/** Record one side of the clip into numbered frames; returns every hash comparison made. */
export async function recordSide(job: SideJob): Promise<HashCheck[]> {
  mkdirSync(job.framesDir, { recursive: true });
  const checks = await runUp(job);
  let next = 0;
  for (let step = job.plan.start; step <= job.plan.end; step++) {
    next = await shoot(job, step, next);
    if (job.plan.checks.includes(step)) checks.push(await check(job, step));
  }
  return checks;
}
