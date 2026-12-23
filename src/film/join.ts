import { renameSync } from "node:fs";
import { joinArgs, runFfmpeg, videoSeconds } from "./ffmpeg.ts";
import { logFilm, madeClips } from "./filmLog.ts";

/** Join the clips the run log lists (up to 10), each after its title card, into one film. */
export async function joinFilm(log: string, out: string): Promise<{ file: string; clips: string[]; seconds: number }> {
  const clips = madeClips(log, 10);
  if (!clips.length) throw new Error("the run log lists no clips to join");
  const tmp = `${out}.${process.pid}.tmp.mp4`;
  await runFfmpeg(joinArgs(clips.flatMap((c) => [c.title, c.clip]), tmp));
  renameSync(tmp, out);
  const result = { file: out, clips: clips.map((c) => c.name), seconds: videoSeconds(out) };
  logFilm(log, "film", "joined", result);
  return result;
}
