import { SETTINGS_SCHEMA, type StyleSettings, validateSettings } from "../players/settings.ts";
import { STYLE_NAME_RE } from "../record/recording.ts";
import { MAX_ANSWER_REASON, cutAtWord, unfenced } from "../util/text.ts";

/** The reason as kept: a longer one (up to MAX_ANSWER_REASON) is cut at a word end. */
export const MAX_COACH_REASON = 200;

/** A playing style the Coach wrote. */
export interface CoachStyle {
  name: string;
  /** One sentence: why this style may find what the others did not. */
  reason: string;
  settings: StyleSettings;
}

const settingProperties = Object.fromEntries(
  Object.entries(SETTINGS_SCHEMA).map(([k, f]) => [k, { type: "number", minimum: f.min, maximum: f.max, description: f.about }]),
);

/** The answer's JSON schema, given to the model word for word and checked by `checkCoachAnswer`. */
export const COACH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["name", "reason", "settings"],
  properties: {
    name: { type: "string", pattern: STYLE_NAME_RE.source, description: "a new style name, not one already played" },
    reason: { type: "string", minLength: 1, maxLength: MAX_ANSWER_REASON, description: "one short sentence, at most 25 words" },
    settings: {
      type: "object",
      additionalProperties: false,
      required: Object.keys(SETTINGS_SCHEMA),
      properties: settingProperties,
      description: "walkMin must not be above walkMax",
    },
  },
} as const;

export type Checked = { style: CoachStyle; errors: [] } | { style: null; errors: string[] };

const KEYS = ["name", "reason", "settings"];

/** The one JSON object of the answer (a code fence round it is allowed), or why there is none. */
function jsonOf(text: string): { value: unknown } | { error: string } {
  const body = unfenced(text);
  try {
    return { value: JSON.parse(body) };
  } catch {
    return { error: "the answer is not one JSON object: write settings as JSON, never code" };
  }
}

function nameErrors(v: unknown, taken: ReadonlySet<string>): string[] {
  if (typeof v !== "string" || !STYLE_NAME_RE.test(v)) return [`name must match ${STYLE_NAME_RE.source}`];
  return taken.has(v) ? [`name ${v} is already a style`] : [];
}

function reasonErrors(v: unknown): string[] {
  if (typeof v !== "string" || !v.trim()) return ["reason must be a sentence"];
  if (v.length > MAX_ANSWER_REASON) return ["reason must be one short sentence, at most 25 words"];
  return /\n|[.!?]\s+\S/.test(v.trim()) ? ["reason must be one sentence"] : [];
}

function keyErrors(o: Record<string, unknown>): string[] {
  const errors = Object.keys(o).filter((k) => !KEYS.includes(k)).map((k) => `unknown field ${k}`);
  for (const k of KEYS) if (!(k in o)) errors.push(`missing field ${k}`);
  return errors;
}

/** Every reason the answer is not exactly the schema. Nothing is repaired: a near miss is rejected too. */
export function checkCoachAnswer(text: string, taken: ReadonlySet<string>): Checked {
  const parsed = jsonOf(text);
  if ("error" in parsed) return { style: null, errors: [parsed.error] };
  const v = parsed.value;
  if (typeof v !== "object" || v === null || Array.isArray(v)) return { style: null, errors: ["the answer must be one JSON object"] };
  const o = v as Record<string, unknown>;
  const errors = [...keyErrors(o), ...nameErrors(o.name, taken), ...reasonErrors(o.reason), ...validateSettings(o.settings)];
  if (errors.length) return { style: null, errors };
  return { style: { name: o.name as string, reason: cutAtWord((o.reason as string).trim(), MAX_COACH_REASON), settings: { ...(o.settings as StyleSettings) } }, errors: [] };
}
