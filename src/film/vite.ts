import { type ChildProcess, spawn } from "node:child_process";
import { createServer } from "node:net";
import { join } from "node:path";

export interface GameServer {
  url: string;
  stop(): Promise<void>;
}

/** A local port nothing listens on right now. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => (addr && typeof addr === "object" ? resolve(addr.port) : reject(new Error("no port"))));
    });
  });
}

/** Only what node needs: no VITE_DISPATCH_URL or DISPATCH_DEV, so the scripted dispatcher runs. */
const bareEnv = (): NodeJS.ProcessEnv => ({ PATH: "/usr/bin:/bin", HOME: process.env.HOME ?? "/tmp", NODE_ENV: "development" });

function waitReady(child: ChildProcess, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let err = "";
    const timer = setTimeout(() => reject(new Error(`vite did not start in ${ms / 1000} s: ${err.slice(-400)}`)), ms);
    child.stderr?.on("data", (d: Buffer) => (err += d.toString()));
    child.stdout?.on("data", (d: Buffer) => {
      if (!d.toString().includes("ready")) return;
      clearTimeout(timer);
      resolve();
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`vite exited with ${code}: ${err.slice(-400)}`));
    });
  });
}

function stopper(child: ChildProcess): () => Promise<void> {
  return () =>
    new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      const kill = setTimeout(() => child.kill("SIGKILL"), 5000);
      child.once("exit", () => {
        clearTimeout(kill);
        resolve();
      });
      child.kill("SIGTERM");
    });
}

/** Serve one checkout with its own vite dev server on a free local port, vite taken from `nodeModules`. */
export async function startGameServer(checkout: string, nodeModules: string, cacheDir: string): Promise<GameServer> {
  const port = await freePort();
  const entry = join(nodeModules, "vite/dist/node/index.js");
  const child = spawn(process.execPath, [join(import.meta.dirname, "viteChild.ts"), entry, checkout, String(port), cacheDir], {
    cwd: checkout,
    env: bareEnv(),
    stdio: ["pipe", "pipe", "pipe"],
  });
  const stop = stopper(child);
  try {
    await waitReady(child, 60_000);
  } catch (e) {
    await stop();
    throw e;
  }
  return { url: `http://127.0.0.1:${port}/`, stop };
}
