import { readFile, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize, resolve, sep } from "node:path";
import type { WorldState } from "@core/types";

/** Everything the HTTP layer needs from the village. Owned by `start.ts`. */
export interface VillageHub {
  projectName: string;
  getWorld(): WorldState;
  /** Applies a Prompt_Signal (idempotent) and returns the resulting phase. */
  promptSignal(): WorldState["phase"];
  /** Registers a listener for world updates; returns an unsubscribe function. */
  subscribe(listener: (world: WorldState) => void): () => void;
}

export interface HttpOptions {
  hub: VillageHub;
  /** Directory holding the built Village (`dist/web`). Missing directory yields 404s. */
  webRoot?: string;
  /** Preferred port. 0 lets the OS choose. Busy ports fall through to the next one. */
  port: number;
}

export interface RunningHttp {
  server: Server;
  port: number;
  close(): Promise<void>;
}

const HOST = "127.0.0.1";
const MAX_PORT_TRIES = 100;
const HEARTBEAT_MS = 15_000;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".map": "application/json; charset=utf-8",
};

/** SSE payload: the project name travels with every `world` message for the page title. */
export function worldMessage(projectName: string, world: WorldState): string {
  return `event: world\ndata: ${JSON.stringify({ projectName, world })}\n\n`;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function drain(req: IncomingMessage): Promise<void> {
  return new Promise((done) => {
    req.on("data", () => {});
    req.on("end", () => done());
    req.on("error", () => done());
    req.resume();
  });
}

async function serveStatic(webRoot: string | undefined, urlPath: string, res: ServerResponse): Promise<void> {
  if (!webRoot) return notFound(res);
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath);
  } catch {
    return notFound(res);
  }
  if (rel.endsWith("/")) rel += "index.html";
  const root = resolve(webRoot);
  const file = resolve(root, "." + normalize("/" + rel));
  if (file !== root && !file.startsWith(root + sep)) return notFound(res);
  try {
    const info = await stat(file);
    const target = info.isDirectory() ? join(file, "index.html") : file;
    const data = await readFile(target);
    res.writeHead(200, {
      "content-type": MIME[extname(target)] ?? "application/octet-stream",
      "cache-control": "no-cache",
    });
    res.end(data);
  } catch {
    notFound(res);
  }
}

function notFound(res: ServerResponse): void {
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  res.end("Not found");
}

function createHandler(opts: HttpOptions, getPort: () => number) {
  const { hub, webRoot } = opts;
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    // Reject foreign Host headers (DNS rebinding).
    const port = getPort();
    const host = req.headers.host;
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const method = req.method ?? "GET";

    if (url.pathname === "/api/events" && method === "GET") {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
      });
      res.write(worldMessage(hub.projectName, hub.getWorld()));
      const unsubscribe = hub.subscribe((world) => {
        res.write(worldMessage(hub.projectName, world));
      });
      const beat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);
      beat.unref();
      const cleanup = (): void => {
        clearInterval(beat);
        unsubscribe();
      };
      req.on("close", cleanup);
      res.on("close", cleanup);
      return;
    }

    if (url.pathname === "/api/prompt-signal") {
      if (method !== "POST") {
        res.writeHead(405, { allow: "POST" });
        res.end();
        return;
      }
      await drain(req);
      sendJson(res, 200, { phase: hub.promptSignal() });
      return;
    }

    if (method !== "GET" && method !== "HEAD") {
      res.writeHead(405);
      res.end();
      return;
    }
    if (url.pathname.startsWith("/api/")) return notFound(res);
    await serveStatic(webRoot, url.pathname, res);
  };
}

function listenOn(server: Server, port: number): Promise<void> {
  return new Promise((done, fail) => {
    const onError = (err: Error): void => fail(err);
    server.once("error", onError);
    server.listen(port, HOST, () => {
      server.off("error", onError);
      done();
    });
  });
}

/** Starts the HTTP server on 127.0.0.1 only, moving to the next free port when busy. */
export async function startHttp(opts: HttpOptions): Promise<RunningHttp> {
  let port = opts.port;
  const handler = createHandler(opts, () => port);
  const server = createServer((req, res) => {
    handler(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  const tries = opts.port === 0 ? 1 : MAX_PORT_TRIES;
  for (let i = 0; ; i++) {
    try {
      await listenOn(server, opts.port === 0 ? 0 : opts.port + i);
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EADDRINUSE" || i + 1 >= tries) throw err;
    }
  }
  port = (server.address() as AddressInfo).port;
  return {
    server,
    port,
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}
