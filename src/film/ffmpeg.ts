import { execFileSync, spawn } from "node:child_process";
import { join } from "node:path";
import { projectPath } from "../safety/paths.ts";
import { toolPath } from "./browser.ts";

export const FPS = 60;
/** At most 2 CPU threads for ffmpeg, while the night runs as well. */
const THREADS = ["-filter_complex_threads", "1", "-threads", "2"];
const H264 = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(FPS), "-movflags", "+faststart"];

/** Run ffmpeg by absolute path; the error carries the end of its own message. */
export function runFfmpeg(args: readonly string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(toolPath("ffmpeg"), ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.once("error", reject);
    child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}: ${err.slice(-500)}`))));
  });
}

export interface ClipParts {
  beforeFrames: string;
  afterFrames: string;
  overlay: string;
  slow: string;
  slowFrom: number;
  slowTo: number;
  out: string;
}

/** The ffmpeg arguments that put the two sides next to each other with the captions on top. */
export function clipArgs(p: ClipParts): string[] {
  const seq = (dir: string) => ["-framerate", String(FPS), "-i", join(dir, "%05d.jpg")];
  const graph = [
    "[0:v][1:v]hstack=inputs=2[pair]",
    "[pair][2:v]overlay=0:0[cap]",
    `[cap][3:v]overlay=0:0:enable='between(t,${p.slowFrom.toFixed(3)},${p.slowTo.toFixed(3)})',format=yuv420p[v]`,
  ].join(";");
  return [...seq(p.beforeFrames), ...seq(p.afterFrames), "-i", p.overlay, "-i", p.slow, "-filter_complex", graph, "-map", "[v]", ...THREADS, ...H264, p.out];
}

/** A still card shown for `seconds`. */
export function titleArgs(png: string, seconds: number, out: string): string[] {
  return ["-loop", "1", "-framerate", String(FPS), "-t", String(seconds), "-i", png, "-vf", "format=yuv420p", ...THREADS, ...H264, out];
}

/** Every part, scaled to 1920x1080, joined in order. */
export function joinArgs(parts: readonly string[], out: string): string[] {
  const inputs = parts.flatMap((p) => ["-i", p]);
  const scaled = parts.map((_, k) => `[${k}:v]scale=1920:1080,setsar=1,fps=${FPS}[v${k}]`);
  const concat = `${parts.map((_, k) => `[v${k}]`).join("")}concat=n=${parts.length}:v=1:a=0[v]`;
  return [...inputs, "-filter_complex", [...scaled, concat].join(";"), "-map", "[v]", ...THREADS, ...H264, out];
}

/** Length of a video file, s, as ffprobe reads it. */
export function videoSeconds(file: string): number {
  const out = execFileSync(toolPath("ffprobe"), ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", projectPath(file, "video")], { encoding: "utf8" });
  const seconds = Number(out.trim());
  return Number.isFinite(seconds) ? Math.round(seconds * 100) / 100 : 0;
}
