import { createHash } from "node:crypto";
import type { Frame } from "./frame.ts";

export interface StateHash {
  step: number;
  hash: string;
}

/**
 * Hash of positions, velocities, headings, phase, heat and the police unit
 * list. Numbers go in as their exact shortest text, so any change shows.
 */
export function hashFrame(f: Frame): StateHash {
  const h = createHash("sha256");
  h.update(`${f.step}|${f.time}|${f.phase}|${f.heat}\n`);
  for (const b of f.bodies) {
    h.update(`${b.who}|${b.pos.x}|${b.pos.z}|${b.vel.x}|${b.vel.z}|${b.heading}`);
    if (b.police) h.update(`|${b.police.id}|${b.police.mode}`);
    h.update("\n");
  }
  return { step: f.step, hash: h.digest("hex").slice(0, 16) };
}
