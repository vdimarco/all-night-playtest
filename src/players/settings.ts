/**
 * The one schema for a playing style. The Coach will write new styles as
 * settings objects, so every field has a range and validateSettings checks it.
 */

interface Field {
  min: number;
  max: number;
  /** What the value means to the player. */
  about: string;
}

export const SETTINGS_SCHEMA = {
  aim: { min: 0, max: 1, about: "share of the time the player drives toward its goal; the rest is random input" },
  cruise: { min: 4, max: 34, about: "top speed the player drives at, m/s" },
  steerNoise: { min: 0, max: 1, about: "size of random steering added to aimed driving" },
  throttleNoise: { min: 0, max: 1, about: "size of random throttle added to aimed driving" },
  noiseHold: { min: 0.05, max: 5, about: "seconds each random value is held" },
  handbrakeRate: { min: 0, max: 2, about: "handbrake pulls per second" },
  swapRate: { min: 0, max: 2, about: "swap presses per second" },
  exitRate: { min: 0, max: 1, about: "chance per second of deciding to get out of the car" },
  wallExitShare: { min: 0, max: 1, about: "share of exits made with the driver's side pressed to a wall" },
  walkMin: { min: 0.2, max: 60, about: "shortest time on foot before going back to a car, s" },
  walkMax: { min: 0.2, max: 60, about: "longest time on foot before going back to a car, s" },
  walkToWallShare: { min: 0, max: 1, about: "share of walks that head into the nearest wall" },
  walkToAlleyShare: { min: 0, max: 1, about: "share of walks that head into the nearest alley" },
  standShare: { min: 0, max: 1, about: "share of walks spent standing still" },
} as const satisfies Record<string, Field>;

export type SettingName = keyof typeof SETTINGS_SCHEMA;
export type StyleSettings = Record<SettingName, number>;

export interface Style {
  name: string;
  settings: StyleSettings;
}

export const SETTING_NAMES = Object.keys(SETTINGS_SCHEMA) as SettingName[];

/** Every reason the object is not a valid settings object; empty when it is. */
export function validateSettings(value: unknown): string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return ["settings must be an object"];
  const obj = value as Record<string, unknown>;
  const errors: string[] = [];
  for (const key of Object.keys(obj)) if (!(key in SETTINGS_SCHEMA)) errors.push(`unknown setting ${key}`);
  for (const name of SETTING_NAMES) {
    const v = obj[name];
    const { min, max } = SETTINGS_SCHEMA[name];
    if (typeof v !== "number" || !Number.isFinite(v)) errors.push(`${name} must be a number`);
    else if (v < min || v > max) errors.push(`${name} must be between ${min} and ${max}, got ${v}`);
  }
  if (errors.length === 0 && (obj.walkMin as number) > (obj.walkMax as number)) errors.push("walkMin must not be above walkMax");
  return errors;
}

export function assertSettings(value: unknown): StyleSettings {
  const errors = validateSettings(value);
  if (errors.length) throw new Error(`bad style settings: ${errors.join("; ")}`);
  return value as StyleSettings;
}

/** A player that steers for its goals most of the time counts as trying to finish the night. */
export const isTrying = (s: StyleSettings): boolean => s.aim >= 0.5;

const careful: StyleSettings = {
  aim: 1, cruise: 16, steerNoise: 0.02, throttleNoise: 0, noiseHold: 1,
  handbrakeRate: 0, swapRate: 0.2, exitRate: 0.01, wallExitShare: 0,
  walkMin: 2, walkMax: 6, walkToWallShare: 0, walkToAlleyShare: 0, standShare: 0.3,
};

const clumsy: StyleSettings = {
  aim: 0.85, cruise: 30, steerNoise: 0.5, throttleNoise: 0.4, noiseHold: 0.4,
  handbrakeRate: 0.3, swapRate: 0.5, exitRate: 0.03, wallExitShare: 0.2,
  walkMin: 1, walkMax: 5, walkToWallShare: 0.3, walkToAlleyShare: 0.1, standShare: 0.2,
};

const onFoot: StyleSettings = {
  aim: 1, cruise: 14, steerNoise: 0.05, throttleNoise: 0.05, noiseHold: 0.8,
  handbrakeRate: 0, swapRate: 0.2, exitRate: 0.15, wallExitShare: 0.6,
  walkMin: 1, walkMax: 12, walkToWallShare: 0.4, walkToAlleyShare: 0.3, standShare: 0.4,
};

const random: StyleSettings = {
  aim: 0, cruise: 20, steerNoise: 1, throttleNoise: 1, noiseHold: 0.5,
  handbrakeRate: 0.5, swapRate: 1, exitRate: 0.1, wallExitShare: 0.2,
  walkMin: 0.5, walkMax: 8, walkToWallShare: 0.3, walkToAlleyShare: 0.3, standShare: 0.3,
};

export const STYLES: Record<string, StyleSettings> = { careful, clumsy, "on-foot": onFoot, random };
export const STYLE_NAMES = Object.keys(STYLES);

export function styleByName(name: string): Style {
  const settings = STYLES[name];
  if (!settings) throw new Error(`unknown style ${name}; known: ${STYLE_NAMES.join(", ")}`);
  return { name, settings: { ...settings } };
}
