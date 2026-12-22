import { readFileSync } from "node:fs";
import { hostname } from "node:os";

/** Who holds a lease: written into the lease so another process can tell when the holder is gone. */
export interface Holder {
  pid: number;
  host: string;
  /** Process start time from /proc, so a reused pid is not mistaken for the holder; null where /proc is missing. */
  started: string | null;
}

/** Field 22 of /proc/<pid>/stat, the start time in clock ticks after boot. */
export function processStart(pid: number): string | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? null;
  } catch {
    return null;
  }
}

export const thisHolder = (): Holder => ({ pid: process.pid, host: hostname(), started: processStart(process.pid) });

function pidExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * True only when the holder surely is gone: same host, and its pid is free or
 * now belongs to a process that started later. A holder on another host is
 * left to its lease timeout.
 */
export function holderIsGone(h: Holder): boolean {
  if (h.host !== hostname()) return false;
  if (!pidExists(h.pid)) return true;
  return h.started !== null && processStart(h.pid) !== h.started;
}

export function asHolder(v: unknown): Holder | null {
  const h = v as Partial<Holder> | undefined;
  return h && typeof h.pid === "number" && typeof h.host === "string" ? { pid: h.pid, host: h.host, started: h.started ?? null } : null;
}
