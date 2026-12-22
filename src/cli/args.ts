/** "1-15", "1,3,5" or "2-4,9" as a list of whole numbers. */
export function parseList(text: string): number[] {
  const out: number[] = [];
  for (const part of text.split(",")) {
    const m = /^\s*(-?\d+)\s*(?:-\s*(-?\d+)\s*)?$/.exec(part);
    if (!m) throw new Error(`not a number or range: ${part}`);
    const lo = Number(m[1]);
    const hi = m[2] === undefined ? lo : Number(m[2]);
    if (hi < lo) throw new Error(`range ends before it starts: ${part}`);
    for (let n = lo; n <= hi; n++) out.push(n);
  }
  return out;
}

export function parseInteger(name: string, text: string | undefined, fallback?: number): number {
  if (text === undefined) {
    if (fallback === undefined) throw new Error(`--${name} is required`);
    return fallback;
  }
  const n = Number(text);
  if (!Number.isInteger(n)) throw new Error(`--${name} must be a whole number, got ${text}`);
  return n;
}

/** Run a command line main, printing errors without a stack. */
export function runMain(main: () => Promise<void>): void {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
