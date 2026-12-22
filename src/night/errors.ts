import type { LogEntry } from "../log/runLog.ts";

/** An error's message, short enough for one log line. */
export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 500);

/** Errors that stop the program: the disk is full or cannot be written. Everything else is caught per bug, batch or call. */
export function isFatal(e: unknown): boolean {
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOSPC" || code === "EDQUOT" || code === "EROFS";
}

/** Errors a bug may have before it is put aside for the night. */
export const ERRORS_PER_BUG = 2;

/** "bug error" lines of a bug in the log. */
export const errorsOf = (entries: readonly LogEntry[], bug: string): number =>
  entries.filter((e) => e.step === "bug" && e.result === "error" && e.bug === bug).length;
