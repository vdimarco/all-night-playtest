import { closeSync, existsSync, fstatSync, fsyncSync, mkdirSync, openSync, readFileSync, readSync, writeSync } from "node:fs";
import { dirname } from "node:path";

/** One line of night/run-log.jsonl. */
export interface LogEntry {
  /** UTC, ISO 8601. */
  time: string;
  pid: number;
  step: string;
  result: string;
  bug?: string;
  /** Tirion session id. */
  session?: string;
  /** Small extra facts: counts and measured numbers. */
  data?: Record<string, unknown>;
}

export type LogInput = Omit<LogEntry, "time" | "pid"> & { time?: string; pid?: number };

/** The file ends in the middle of a line: a writer died while appending. */
function endsCutOff(fd: number): boolean {
  const size = fstatSync(fd).size;
  if (size === 0) return false;
  const last = Buffer.alloc(1);
  readSync(fd, last, 0, 1, size - 1);
  return last[0] !== 0x0a;
}

/**
 * Append one entry with a single write, then flush it to disk. If the last line
 * was cut off by a crash, the entry starts on a new line so it stays whole.
 * The file is only ever appended to.
 */
export function appendLog(filePath: string, input: LogInput): LogEntry {
  const entry: LogEntry = { time: input.time ?? new Date().toISOString(), pid: input.pid ?? process.pid, ...stripUndefined(input) };
  mkdirSync(dirname(filePath), { recursive: true });
  const fd = openSync(filePath, "a+");
  try {
    const text = `${endsCutOff(fd) ? "\n" : ""}${JSON.stringify(entry)}\n`;
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return entry;
}

function stripUndefined(input: LogInput): Omit<LogEntry, "time" | "pid"> {
  const { time: _t, pid: _p, ...rest } = input;
  return Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as Omit<LogEntry, "time" | "pid">;
}

export interface LogRead {
  entries: LogEntry[];
  /** Lines that were cut off by a crash and skipped. */
  cutOff: number;
}

function parseEntry(line: string): LogEntry | null {
  try {
    const v = JSON.parse(line) as LogEntry;
    return v && typeof v === "object" && typeof v.step === "string" ? v : null;
  } catch {
    return null;
  }
}

/**
 * Read every whole entry. A cut-off line (the last one, or one a later writer
 * started a new line after) is skipped and counted. Any other bad line throws.
 */
export function readLog(filePath: string): LogRead {
  if (!existsSync(filePath)) return { entries: [], cutOff: 0 };
  const text = readFileSync(filePath, "utf8");
  const lines = text.split("\n");
  const entries: LogEntry[] = [];
  let cutOff = 0;
  lines.forEach((line, k) => {
    if (line === "") return;
    const e = parseEntry(line);
    if (e) entries.push(e);
    else if (isCutOff(line, k === lines.length - 1)) cutOff++;
    else throw new Error(`${filePath} line ${k + 1} is not a log entry`);
  });
  return { entries, cutOff };
}

const ENTRY_HEAD = '{"time":"';

/** A cut-off line is the start of an entry: the last line, or a line a later writer started a new line after. */
const isCutOff = (line: string, isLast: boolean): boolean => isLast || line.startsWith(ENTRY_HEAD) || ENTRY_HEAD.startsWith(line);

/**
 * Write a heartbeat line every `everyMs` with what `facts` reports (nights
 * played so far, say). Returns a stop function. The timer does not keep the
 * process alive.
 */
export function startHeartbeat(filePath: string, facts: () => Record<string, unknown>, everyMs = 60_000): () => void {
  const timer = setInterval(() => appendLog(filePath, { step: "heartbeat", result: "alive", data: facts() }), everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
