const FENCE = "```";

/** The text inside one code fence round the whole answer (```json allowed), trimmed; else the trimmed text. */
export function unfenced(text: string): string {
  const t = text.trim();
  if (t.length < 2 * FENCE.length || !t.startsWith(FENCE) || !t.endsWith(FENCE)) return t;
  const inner = t.slice(FENCE.length, -FENCE.length);
  return (inner.startsWith("json") ? inner.slice("json".length) : inner).trim();
}
