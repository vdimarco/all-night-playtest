import { readFileSync } from "node:fs";
import { STYLE_NAMES } from "../players/settings.ts";
import { projectPath } from "../safety/paths.ts";
import { COMMIT_RE, type FixerProgram } from "../safety/programs.ts";

/** The one settings file of a night: the Fixer and its caps, the Players, the shrinker. */
export interface NightSettings {
  /** Folder for the log, queue, workflow runs, bug folders and worktrees. */
  runDir: string;
  game: { dir: string; baseCommit: string };
  fixer: FixerSettings;
  players: PlayerSettings;
  shrink: { maxReplays: number; maxSeconds: number };
  /** Seconds the bug loop waits when there is no job. */
  bugPollSeconds: number;
  crew: CrewSettings;
  coach: CoachSettings;
}

/** When the Coach writes a new playing style. */
export interface CoachSettings {
  coach: "agent" | "off";
  /** Nights played with no new bug before the Coach is asked. */
  afterNights: number;
  /** Most Coach runs a night. */
  perNight: number;
}

export const DEFAULT_COACH: CoachSettings = { coach: "agent", afterNights: 256, perNight: 4 };

/** Which Judge and Referee: the real ones, or the simple ones the kill test's stand-in Fixer needs. */
export interface CrewSettings {
  judge: "full" | "simple";
  referee: "agent" | "simple";
  /** Model of the Omega agents, run by the claude program. */
  agentModel: string;
  agentSeconds: number;
  /** Fresh nights the Judge plays on each version, and variations near the bug. */
  judgeNights: number;
  judgeVariations: number;
  judgeWorkers: number;
}

export const DEFAULT_CREW: CrewSettings = {
  judge: "full", referee: "agent", agentModel: "claude-sonnet-5-5", agentSeconds: 120, judgeNights: 200, judgeVariations: 50, judgeWorkers: 4,
};

export interface FixerSettings {
  /** `tirion`, or `node` with a script as the first argument (the stand-in in tests). */
  program: FixerProgram;
  /** Arguments before Tirion's own; only the stand-in uses them. */
  args: string[];
  /** TIRION_BUILD_BASE_MODEL. */
  model: string;
  /** Fixer runs a night, counted from the run log. A killed run counts. */
  runsPerNight: number;
  minutesPerRun: number;
  attemptsPerBug: number;
  /** Wait after the provider is unavailable for a usage or rate limit, or exit 75 that does not say why. */
  retryWaitSeconds: number;
  /** Wait after a dropped provider connection. */
  connectionRetrySeconds: number;
}

export interface PlayerSettings {
  workers: number;
  /** Nights per batch; the Players look for a new tip between batches. */
  batch: number;
  firstSeed: number;
  nights: number[];
  styles: string[];
  /** Stop playing after this many nights; null plays until the night ends. */
  maxNights: number | null;
}

export const DEFAULT_SETTINGS_FILE = "night.settings.json";

type Obj = Record<string, unknown>;

function obj(v: unknown, what: string): Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error(`settings: ${what} must be an object`);
  return v as Obj;
}

function int(o: Obj, key: string, min: number, max: number): number {
  const v = o[key];
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new Error(`settings: ${key} must be a whole number from ${min} to ${max}`);
  return v;
}

function text(o: Obj, key: string, re: RegExp): string {
  const v = o[key];
  if (typeof v !== "string" || !re.test(v)) throw new Error(`settings: ${key} is missing or not allowed`);
  return v;
}

const ARG_RE = /^[\w./@=:+-]{1,200}$/;

/** Arguments are plain words; any that names a file must be inside the project. */
function fixerArgs(v: unknown): string[] {
  if (!Array.isArray(v)) throw new Error("settings: fixer.args must be a list");
  return v.map((a) => {
    if (typeof a !== "string" || !ARG_RE.test(a)) throw new Error("settings: fixer.args holds a value that is not allowed");
    return a.includes("/") ? projectPath(a, "fixer argument") : a;
  });
}

function parseFixer(v: unknown): FixerSettings {
  const o = obj(v, "fixer");
  const program = text(o, "program", /^(tirion|node)$/) as FixerProgram;
  const args = fixerArgs(o.args ?? []);
  if (program === "node" && !args[0]) throw new Error("settings: fixer program node needs a script as its first argument");
  return {
    program, args,
    model: text(o, "model", /^[\w.:-]{1,80}$/),
    runsPerNight: int(o, "runsPerNight", 0, 1000),
    minutesPerRun: int(o, "minutesPerRun", 1, 240),
    attemptsPerBug: int(o, "attemptsPerBug", 1, 10),
    retryWaitSeconds: int(o, "retryWaitSeconds", 0, 86_400),
    connectionRetrySeconds: o.connectionRetrySeconds === undefined ? 60 : int(o, "connectionRetrySeconds", 0, 86_400),
  };
}

function parsePlayers(v: unknown): PlayerSettings {
  const o = obj(v, "players");
  const nights = o.nights;
  const styles = o.styles;
  if (!Array.isArray(nights) || !nights.length || !nights.every((n) => Number.isInteger(n) && n >= 1 && n <= 99)) throw new Error("settings: players.nights must be night numbers");
  if (!Array.isArray(styles) || !styles.length || !styles.every((s) => typeof s === "string" && STYLE_NAMES.includes(s))) throw new Error(`settings: players.styles must be from ${STYLE_NAMES.join(", ")}`);
  return {
    workers: int(o, "workers", 1, 64),
    batch: int(o, "batch", 1, 10_000),
    firstSeed: int(o, "firstSeed", 0, 1e9),
    nights: nights as number[],
    styles: styles as string[],
    maxNights: o.maxNights === null || o.maxNights === undefined ? null : int(o, "maxNights", 0, 1e9),
  };
}

function parseCrew(v: unknown): CrewSettings {
  if (v === undefined) return { ...DEFAULT_CREW };
  const o = { ...DEFAULT_CREW, ...obj(v, "crew") } as Obj;
  return {
    judge: text(o, "judge", /^(full|simple)$/) as CrewSettings["judge"],
    referee: text(o, "referee", /^(agent|simple)$/) as CrewSettings["referee"],
    agentModel: text(o, "agentModel", /^[\w.:-]{1,80}$/),
    agentSeconds: int(o, "agentSeconds", 5, 3600),
    judgeNights: int(o, "judgeNights", 1, 10_000),
    judgeVariations: int(o, "judgeVariations", 1, 10_000),
    judgeWorkers: int(o, "judgeWorkers", 1, 64),
  };
}

function parseCoach(v: unknown): CoachSettings {
  const o = { ...DEFAULT_COACH, ...(v === undefined ? {} : obj(v, "coach")) } as Obj;
  return {
    coach: text(o, "coach", /^(agent|off)$/) as CoachSettings["coach"],
    afterNights: int(o, "afterNights", 1, 1e6),
    perNight: int(o, "perNight", 0, 100),
  };
}

/** Check a parsed settings object; throws with the first reason it is not valid. */
export function parseSettings(v: unknown): NightSettings {
  const o = obj(v, "the file");
  const game = obj(o.game, "game");
  const shrink = obj(o.shrink, "shrink");
  return {
    runDir: projectPath(text(o, "runDir", /^[\w./-]{1,200}$/), "runDir"),
    game: { dir: projectPath(text(game, "dir", /^[\w./-]{1,200}$/), "game.dir"), baseCommit: text(game, "baseCommit", COMMIT_RE) },
    fixer: parseFixer(o.fixer),
    players: parsePlayers(o.players),
    shrink: { maxReplays: int(shrink, "maxReplays", 3, 1e6), maxSeconds: int(shrink, "maxSeconds", 1, 86_400) },
    bugPollSeconds: int(o, "bugPollSeconds", 1, 3600),
    crew: parseCrew(o.crew),
    coach: parseCoach(o.coach),
  };
}

export function loadSettings(file: string = DEFAULT_SETTINGS_FILE): NightSettings {
  return parseSettings(JSON.parse(readFileSync(projectPath(file, "settings file"), "utf8")));
}
