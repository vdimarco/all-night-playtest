import type { Frame } from "../world/frame.ts";
import { type Finding, type RuleName, round2 } from "./types.ts";

interface Open {
  step: number;
  time: number;
  lastStep: number;
  who: string;
  position: { x: number; z: number };
  detail: string;
}

/**
 * Tracks conditions that last: each key is open while it is seen every step.
 * When a key is not seen, or the run ends, it becomes a finding if it lasted
 * at least `minSeconds`.
 */
export class Episodes {
  private open = new Map<string, Open>();
  private readonly rule: RuleName;
  private readonly minSeconds: number;

  constructor(rule: RuleName, minSeconds: number) {
    this.rule = rule;
    this.minSeconds = minSeconds;
  }

  see(frame: Frame, key: string, who: string, pos: { x: number; z: number }, detail: string): void {
    const cur = this.open.get(key);
    if (cur && cur.lastStep === frame.step - 1) {
      cur.lastStep = frame.step;
      return;
    }
    this.open.set(key, { step: frame.step, time: frame.time, lastStep: frame.step, who, position: { x: round2(pos.x), z: round2(pos.z) }, detail });
  }

  /** Close every key not seen this step. */
  close(frame: Frame): Finding[] {
    return this.take(frame, (o) => o.lastStep < frame.step);
  }

  /** Close every key; the run is over. */
  finish(frame: Frame): Finding[] {
    return this.take(frame, () => true);
  }

  private take(frame: Frame, done: (o: Open) => boolean): Finding[] {
    const out: Finding[] = [];
    for (const [key, o] of this.open) {
      if (!done(o)) continue;
      this.open.delete(key);
      const seconds = round2((o.lastStep - o.step + 1) * frame.dt);
      if (seconds + 1e-9 < this.minSeconds) continue;
      out.push({ rule: this.rule, step: o.step, time: round2(o.time), seconds, who: o.who, position: o.position, detail: o.detail });
    }
    return out;
  }
}
