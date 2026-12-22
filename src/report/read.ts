import type { LogEntry } from "../log/runLog.ts";

/** Small readers for the loosely typed data of a log line. Anything of another type is "not in the log". */
export const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
export const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export const field = (e: LogEntry | undefined, key: string): unknown => e?.data?.[key];

/** Milliseconds since 1970 of an entry's time, or null when its time is not a date. */
export function msOf(e: LogEntry): number | null {
  const t = Date.parse(e.time);
  return Number.isNaN(t) ? null : t;
}

/** "3h 04m 05s", "4m 05s" or "5s". */
export function duration(ms: number): string {
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  if (h) return `${h}h ${two(m)}m ${two(s)}s`;
  return m ? `${m}m ${two(s)}s` : `${s}s`;
}

/** The rule of a finding line: its own field, else the start of its bug key. */
export function ruleOf(e: LogEntry): string | null {
  return str(field(e, "rule")) ?? str(field(e, "key"))?.split(":")[0] ?? null;
}

/** Counts in a Record field, such as perStyle; only whole numbers are kept. */
export function counts(v: unknown): [string, number][] {
  if (typeof v !== "object" || v === null) return [];
  return Object.entries(v).flatMap(([k, n]) => (num(n) === null ? [] : [[k, n as number] as [string, number]]));
}

export function add(map: Map<string, number>, key: string, n = 1): void {
  map.set(key, (map.get(key) ?? 0) + n);
}
