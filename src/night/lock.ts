import { closeSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { asHolder, type Holder, holderIsGone, thisHolder } from "../bugs/holder.ts";

export interface Lock {
  /** The pid of a dead holder whose lock was taken over. */
  tookOverFrom: number | null;
  release(): void;
}

function tryCreate(path: string, me: Holder): boolean {
  let fd: number;
  try {
    fd = openSync(path, "wx");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw err;
  }
  try {
    writeSync(fd, JSON.stringify(me));
  } finally {
    closeSync(fd);
  }
  return true;
}

function readHolder(path: string): Holder | null {
  try {
    return asHolder(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return null; // half written or gone: no live holder can be read from it
  }
}

/**
 * One copy at a time: a lock file holding the pid. A lock whose process is gone
 * (or a file that cannot be read) is stale and taken over.
 */
export function takeLock(path: string): Lock {
  const me = thisHolder();
  let tookOverFrom: number | null = null;
  for (let tries = 0; tries < 3; tries++) {
    if (tryCreate(path, me)) return { tookOverFrom, release: () => releaseIfMine(path, me) };
    const holder = readHolder(path);
    if (holder && !holderIsGone(holder)) throw new Error(`another copy is running (pid ${holder.pid}); lock file ${path}`);
    tookOverFrom = holder?.pid ?? tookOverFrom;
    try {
      unlinkSync(path);
    } catch {
      // another process removed it first; try again
    }
  }
  throw new Error(`could not take the lock file ${path}`);
}

function releaseIfMine(path: string, me: Holder): void {
  const holder = readHolder(path);
  if (holder?.pid === me.pid && holder.started === me.started) unlinkSync(path);
}
