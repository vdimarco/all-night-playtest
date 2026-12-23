import type { LoadedGame } from "../game/loader.ts";
import type { GameLike, PlayerInput } from "../game/types.ts";
import { Player } from "../players/player.ts";
import { Rng, seedFrom } from "../players/rng.ts";
import { type Style, assertSettings, isTrying } from "../players/settings.ts";
import { FORMAT_VERSION, InputRecorder, MATHS_VERSION, type Recording, expandInputs, normalizeInput } from "../record/recording.ts";
import { type Finding, RuleBook, allRules } from "../rules/index.ts";
import { LIMITS } from "../rules/limits.ts";
import { type Frame, FrameBuilder } from "../world/frame.ts";
import { type StateHash, hashFrame } from "../world/hash.ts";

export interface RunResult {
  findings: Finding[];
  hashes: StateHash[];
  steps: number;
  endPhase: string;
  seconds: number;
}

export interface PlayResult extends RunResult {
  recording: Recording;
}

export interface PlayOptions {
  seed: number;
  night: number;
  style: Style;
  /** Which of the night's jobs to take; picked from the player's numbers when left out. */
  jobIndex?: number;
  /** Picks another stream of the player's random numbers, for searching. */
  variant?: number;
  dt?: number;
  /** Sees each frame after the rules did; it must not change it. */
  observe?: (frame: Frame) => void;
}

/** A fresh city and game for one night; the game changes its city, so nothing is shared. */
function newGame(g: LoadedGame, seed: number, night: number): GameLike {
  const campaign = g.module.newCampaign();
  campaign.night = night;
  return new g.module.Game(g.module.generateCity(seed), campaign);
}

/** The steps of one run: input, step, empty events, frame, rules, hash. */
function simulate(
  g: LoadedGame,
  game: GameLike,
  dt: number,
  trying: boolean,
  next: (game: GameLike) => PlayerInput | null,
  observe?: (frame: Frame) => void,
): RunResult {
  const frames = new FrameBuilder(g.module);
  const rules = new RuleBook(allRules(trying));
  const hashes: StateHash[] = [];
  const maxSteps = Math.ceil(LIMITS.nightLimitSeconds / dt);
  let frame = frames.build(game, 0, dt);
  let step = 0;
  while (!game.over && step < maxSteps) {
    const input = next(game);
    if (!input) break;
    game.step(dt, input);
    game.events.length = 0; // the page empties it each frame too
    step++;
    frame = frames.build(game, step, dt);
    rules.check(frame);
    observe?.(frame);
    if (step % LIMITS.hashEverySteps === 0) hashes.push(hashFrame(frame));
  }
  if (step % LIMITS.hashEverySteps !== 0) hashes.push(hashFrame(frame));
  return { findings: rules.finish(frame), hashes, steps: step, endPhase: game.phase, seconds: game.time };
}

/** Play one night with a style, saving every input exactly as played. */
export function playNight(g: LoadedGame, opts: PlayOptions): PlayResult {
  const dt = opts.dt ?? LIMITS.dt;
  const style: Style = { name: opts.style.name, settings: assertSettings(opts.style.settings) };
  const rng = new Rng(seedFrom(opts.seed, opts.night, style.name, opts.variant ?? 0));
  const game = newGame(g, opts.seed, opts.night);
  const jobIndex = opts.jobIndex ?? rng.int(0, game.jobs.length - 1);
  const job = game.jobs[jobIndex];
  if (!job) throw new Error(`night ${opts.night} on seed ${opts.seed} has no job ${jobIndex}`);
  game.selectJob(job.id);
  const player = new Player(g.module, style, rng);
  const recorder = new InputRecorder();
  const result = simulate(g, game, dt, isTrying(style.settings), (gm) => {
    const input = normalizeInput(player.decide(gm, dt));
    recorder.push(input);
    return input;
  }, opts.observe);
  const recording: Recording = {
    format: FORMAT_VERSION,
    maths: MATHS_VERSION,
    gameCommit: g.commit,
    seed: opts.seed,
    night: opts.night,
    jobIndex,
    dt,
    style,
    steps: recorder.steps,
    inputs: recorder.runs,
  };
  return { ...result, recording };
}

/**
 * Play the saved inputs again on a checkout. Rule 7: same inputs, same hashes and findings.
 * `observe` sees each frame after the rules did; it must not change it.
 */
export function replay(rec: Recording, g: LoadedGame, observe?: (frame: Frame) => void): RunResult {
  const game = newGame(g, rec.seed, rec.night);
  const job = game.jobs[rec.jobIndex];
  if (!job) throw new Error(`night ${rec.night} on seed ${rec.seed} has no job ${rec.jobIndex}`);
  game.selectJob(job.id);
  const inputs = expandInputs(rec.inputs);
  return simulate(g, game, rec.dt, isTrying(rec.style.settings), () => {
    const n = inputs.next();
    return n.done ? null : n.value;
  }, observe);
}
