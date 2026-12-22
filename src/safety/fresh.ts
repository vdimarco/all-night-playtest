/** The characters a checked name may hold: letters, digits, `_`, `.` and `-`. */
export const NAME_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.-";

/** A whole-word name of those characters, 1 to 255 long. */
export const NAME_RE = /^[\w.-]{1,255}$/;

const NUMBER_CHARS = "0123456789.-+e";
const NUMBER_RE = /^-?\d+(?:\.\d+)?(?:e[-+]\d+)?$/;

/**
 * A new string, equal to `text`, built only from characters of `alphabet`, when
 * `re` matches `text` and every character is in the alphabet; else null. Nothing of
 * the input is passed on: each character is looked up in the fixed alphabet.
 */
export function rebuilt(text: unknown, re: RegExp, alphabet: string = NAME_CHARS): string | null {
  if (typeof text !== "string" || !re.test(text)) return null;
  let out = "";
  for (const c of text) {
    const k = alphabet.indexOf(c);
    if (k < 0) return null;
    out += alphabet[k];
  }
  return out;
}

/** A finite number, read back from a string rebuilt from its digits; null when `v` is not one. */
export function freshNumber(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  const text = rebuilt(String(v), NUMBER_RE, NUMBER_CHARS);
  return text === null ? null : Number(text);
}
