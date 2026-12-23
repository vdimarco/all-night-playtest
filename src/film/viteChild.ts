/**
 * Serves one game checkout with vite: `node viteChild.ts VITE_ENTRY ROOT PORT CACHE_DIR`.
 * Started by vite.ts with a bare environment, so no dispatcher address reaches the page
 * and the scripted dispatcher runs. Prints "ready" once it listens; exits when its stdin closes.
 */
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

interface ViteServer {
  listen(): Promise<unknown>;
  close(): Promise<void>;
}

const [entry, root, port, cacheDir] = process.argv.slice(2);
if (!entry || !root || !port || !cacheDir) throw new Error("usage: viteChild.ts VITE_ENTRY ROOT PORT CACHE_DIR");
const vite = (await import(pathToFileURL(entry).href)) as { createServer(o: object): Promise<ViteServer> };
const server = await vite.createServer({
  root,
  configFile: join(root, "vite.config.ts"),
  cacheDir,
  logLevel: "error",
  clearScreen: false,
  // node_modules is a link to the game's own; vite may serve files from where it really is.
  server: { host: "127.0.0.1", port: Number(port), strictPort: true, hmr: false, watch: null, fs: { allow: [root, realpathSync(join(root, "node_modules"))] } },
});
await server.listen();
process.stdout.write("ready\n");
const stop = () => void server.close().finally(() => process.exit(0));
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
// The parent holds our stdin open; when it dies, even by kill -9, stdin ends and so do we.
process.stdin.on("end", stop);
process.stdin.on("close", stop);
process.stdin.resume();
