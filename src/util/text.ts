const FENCE = "```";

/** The longest reason an agent may give; longer is off the schema. Models cannot count characters, so this is loose. */
export const MAX_ANSWER_REASON = 1000;

/** Control characters and runs of white space become one space; nothing is cut. */
export function flatLine(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
}

/** The text cut to at most `max` characters at a word end, with "…" when it was cut. */
export function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 1);
  const space = head.lastIndexOf(" ");
  const cut = (space > 0 ? head.slice(0, space) : head).trimEnd();
  return `${cut}…`;
}

/** The start of a rejected answer, kept in the log as data. */
export const answerStart = (text: string): string => text.slice(0, 300);

/** The text inside one code fence round the whole answer (```json allowed), trimmed; else the trimmed text. */
export function unfenced(text: string): string {
  const t = text.trim();
  if (t.length < 2 * FENCE.length || !t.startsWith(FENCE) || !t.endsWith(FENCE)) return t;
  const inner = t.slice(FENCE.length, -FENCE.length);
  return (inner.startsWith("json") ? inner.slice("json".length) : inner).trim();
}
