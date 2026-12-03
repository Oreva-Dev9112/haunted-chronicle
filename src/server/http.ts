import { readFile, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, extname, join, normalize, resolve, sep } from "node:path";
import type { StateResponse } from "@core/api";
import { citizenDetails, encodeDetails, type DetailWire } from "@core/details";
import { finishGate } from "@core/finished";
import { deriveProblems } from "@core/problems";
import type { Snapshot, WorldState } from "@core/types";
import { createToken, injectToken, tokenMatches } from "./token";

/** Everything the HTTP layer needs from the village. Owned by `start.ts`. */
export interface VillageHub {
  projectName: string;
  /** Canonical project root, answered by `GET /__haunted_ping` for liveness checks (req 23.2). */
  projectRoot: string;
  getWorld(): WorldState;
  /** The Snapshot the current World_State was derived from (req 16.4). */
  getSnapshot(): Snapshot;
  /** Applies a Prompt_Signal (idempotent) and returns the resulting phase. */
  promptSignal(): WorldState["phase"];
  /** Applies the user's finish declaration (gate already checked by the HTTP layer) and publishes the new world. */
  declareFinished(): WorldState;
  /** Registers a listener for world updates; returns an unsubscribe function. */
  subscribe(listener: (world: WorldState) => void): () => void;
}

export interface HttpOptions {
  hub: VillageHub;
  /** Directory holding the built Village (`dist/web`). Missing directory yields 404s. */
  webRoot?: string;
  /** Preferred port. 0 lets the OS choose. Busy ports fall through to the next one unless `strictPort`. */
  port: number;
  /** When true, a busy port rejects with EADDRINUSE instead of trying the next one. */
  strictPort?: boolean;
  /** Clock for `serverTimeMs` in `/api/state`. Defaults to `Date.now`. */
  now?: () => number;
  /** Finish token. Defaults to a fresh 128-bit token per server start. Exposed only in `index.html`. */
  token?: string;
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
  ".mp3": "audio/mpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".map": "application/json; charset=utf-8",
};

/**
 * SSE payload: the project name travels with every `world` message for the page title. The whole
 * World_State is sent, so `chronicle` (closed entries, phase-blind per req 15.9) is always included;
 * the Village decides what to show (req 15.5).
 */
/**
 * Body of `GET /api/state`: the real Snapshot and World_State with the problems derived from them.
 * Never filtered by Phase or View_Mode, and holds no token (req 16.4, 16.12, 21.11).
 */
export function stateResponse(snapshot: Snapshot, world: WorldState, serverTimeMs: number): StateResponse {
  return { snapshot, world, problems: deriveProblems(snapshot, world), serverTimeMs };
}

export function worldMessage(projectName: string, world: WorldState, canFinish = false, details?: DetailWire[]): string {
  // `canFinish` is the core finish gate evaluated on the same Snapshot, so the page needs no second source.
  // `details` (hover-card facts, one compact entry per citizen) holds numbers, paths and line numbers, never a secret value.
  return `event: world\ndata: ${JSON.stringify(details === undefined ? { projectName, world, canFinish } : { projectName, world, canFinish, details })}\n\n`;
}

/**
 * Hover-card facts for the SSE message, computed once per derivation: the memo is keyed by the identity of the
 * Snapshot and of the citizens array, so every client and every tick-only world reuse the same entries.
 */
export function detailsMemo(): (snapshot: Snapshot, world: WorldState) => DetailWire[] {
  let snap: Snapshot | null = null;
  let citizens: WorldState["citizens"] | null = null;
  let wire: DetailWire[] = [];
  return (snapshot, world) => {
    if (snap !== snapshot || citizens !== world.citizens) {
      wire = encodeDetails(citizenDetails(snapshot, world), world);
      snap = snapshot;
      citizens = world.citizens;
    }
    return wire;
  };
}

/**
 * Wraps a writer so a message identical to the one just sent is dropped. A scan or a tick can publish a new
 * World_State object that serialises to the same message; the page would parse and rebuild everything for nothing.
 */
export function skipRepeats(write: (message: string) => void): (message: string) => void {
  let last: string | null = null;
  return (message) => {
    if (message === last) return;
    last = message;
    write(message);
  };
}
function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

// ---- POST /api/focus (cosmetic, task 23.24) -------------------------------------------------------

/** Largest `/api/focus` body, longest path and the rate limit (requests accepted per second). */
export const FOCUS_MAX_BODY_BYTES = 2048;
export const FOCUS_MAX_PATH = 512;
export const FOCUS_MAX_PER_SECOND = 5;

/** SSE message of a focus request. A separate event type from `world`: never part of World_State or `/api/state`. */
export function focusMessage(path: string, atMs: number): string {
  return `event: focus\ndata: ${JSON.stringify({ path, atMs })}\n\n`;
}

/**
 * Pure: the project-relative path of a `/api/focus` body, or null when the body is not JSON of the form
 * `{ "path": "<non-empty string, 512 chars or fewer, relative, no .. segments>" }`.
 */
export function parseFocusBody(text: string): string | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const path = (body as { path?: unknown }).path;
  if (typeof path !== "string" || path.length === 0 || path.length > FOCUS_MAX_PATH) return null;
  if (path.startsWith("/") || path.includes("\\") || path.includes("\0")) return null;
  if (path.split("/").some((seg) => seg === ".." || seg === "")) return null;
  return path;
}

/** Reads a request body up to `max` bytes; null when it is larger (the rest is discarded). */
function readBody(req: IncomingMessage, max: number): Promise<string | null> {
  return new Promise((done) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > max) over = true;
      else chunks.push(c);
    });
    req.on("end", () => done(over ? null : Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => done(null));
    req.resume();
  });
}

function drain(req: IncomingMessage): Promise<void> {
  return new Promise((done) => {
    req.on("data", () => {});
    req.on("end", () => done());
    req.on("error", () => done());
    req.resume();
  });
}

async function serveStatic(
  webRoot: string | undefined,
  urlPath: string,
  res: ServerResponse,
  token: string,
): Promise<void> {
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
    if (basename(target) === "index.html") {
      // The only place the finish token is ever sent (req 13.6).
      res.writeHead(200, { "content-type": MIME[".html"]!, "cache-control": "no-store" });
      res.end(injectToken(data.toString("utf8"), token));
      return;
    }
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
  const now = opts.now ?? Date.now;
  const token = opts.token ?? createToken();
  // Open `/api/events` connections, for the cosmetic `focus` event.
  const focusClients = new Set<(text: string) => void>();
  const focusTimes: number[] = [];
  const detailsOf = detailsMemo();
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    // Reject foreign Host headers (DNS rebinding) on every route, before routing (req 23.9).
    // Only `127.0.0.1:<port>` and `localhost:<port>` pass; a missing Host fails too.
    const port = getPort();
    const host = req.headers.host;
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const method = req.method ?? "GET";

    // Liveness probe for the one-server protocol (req 23.2). No token, no state.
    if (url.pathname === "/__haunted_ping" && method === "GET") {
      sendJson(res, 200, { app: "haunted-chronicle", projectRoot: hub.projectRoot, pid: process.pid });
      return;
    }

    if (url.pathname === "/api/state") {
      if (method !== "GET") {
        res.writeHead(405, { allow: "GET" });
        res.end();
        return;
      }
      sendJson(res, 200, stateResponse(hub.getSnapshot(), hub.getWorld(), now()));
      return;
    }

    if (url.pathname === "/api/events" && method === "GET") {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
      });
      const message = (world: WorldState): string =>
        worldMessage(hub.projectName, world, finishGate(hub.getSnapshot(), world).ok, detailsOf(hub.getSnapshot(), world));
      const send = skipRepeats((text) => res.write(text));
      const sendFocus = (text: string): void => {
        res.write(text);
      };
      focusClients.add(sendFocus);
      send(message(hub.getWorld()));
      const unsubscribe = hub.subscribe((world) => {
        send(message(world));
      });
      const beat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);
      beat.unref();
      const cleanup = (): void => {
        clearInterval(beat);
        focusClients.delete(sendFocus);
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

    // Read-only status for the MCP server. Sets nothing and needs no token (req 13.4).
    if (url.pathname === "/api/finish-status") {
      if (method !== "GET") {
        res.writeHead(405, { allow: "GET" });
        res.end();
        return;
      }
      const gate = finishGate(hub.getSnapshot(), hub.getWorld());
      sendJson(res, 200, { finished: hub.getWorld().finished, canFinish: gate.ok });
      return;
    }

    // Cosmetic only: the orb spotlights a file for a few seconds. Needs a same-origin request (a valid Host, checked above,
    // and an Origin equal to this server), no token. Sets nothing, saves nothing, and is not part of `/api/state`.
    if (url.pathname === "/api/focus") {
      if (method !== "POST") {
        res.writeHead(405, { allow: "POST" });
        res.end();
        return;
      }
      const origin = req.headers.origin;
      if (origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) {
        await drain(req);
        sendJson(res, 403, { error: "forbidden" });
        return;
      }
      const text = await readBody(req, FOCUS_MAX_BODY_BYTES);
      if (text === null) {
        res.writeHead(413, { "content-type": "application/json; charset=utf-8", connection: "close" });
        res.end(JSON.stringify({ error: "too_large" }));
        return;
      }
      const path = parseFocusBody(text);
      const known = path !== null && (hub.getSnapshot().files.some((f) => f.path === path) || hub.getWorld().tombstones.some((t) => t.path === path));
      if (path === null || !known) {
        sendJson(res, 400, { error: "bad_request" });
        return;
      }
      const at = now();
      while (focusTimes.length > 0 && at - focusTimes[0]! >= 1000) focusTimes.shift();
      if (focusTimes.length >= FOCUS_MAX_PER_SECOND) {
        res.writeHead(429, { "content-type": "application/json; charset=utf-8", "retry-after": "1" });
        res.end(JSON.stringify({ error: "rate_limited" }));
        return;
      }
      focusTimes.push(at);
      const message = focusMessage(path, at);
      for (const send of focusClients) send(message);
      res.writeHead(204, { "cache-control": "no-store" });
      res.end();
      return;
    }

    if (url.pathname === "/api/finish") {
      if (method !== "POST") {
        res.writeHead(405, { allow: "POST" });
        res.end();
        return;
      }
      await drain(req);
      // Same-origin check: a missing Origin is rejected too. No CORS headers are ever sent, and the
      // token travels in a custom header, never a cookie, so a cross-site page cannot forge this.
      const origin = req.headers.origin;
      const originOk = origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
      const header = req.headers["x-haunted-token"];
      if (!originOk || typeof header !== "string" || !tokenMatches(token, header)) {
        sendJson(res, 403, { error: "forbidden" });
        return;
      }
      const gate = finishGate(hub.getSnapshot(), hub.getWorld());
      if (!gate.ok) {
        sendJson(res, 409, { error: "gate_closed", blockers: gate.blockers });
        return;
      }
      const world = hub.declareFinished();
      sendJson(res, 200, { finished: world.finished });
      return;
    }

    if (method !== "GET" && method !== "HEAD") {
      res.writeHead(405);
      res.end();
      return;
    }
    if (url.pathname.startsWith("/api/")) return notFound(res);
    await serveStatic(webRoot, url.pathname, res, token);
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
  // requireHostHeader: false lets the handler answer a missing Host with 403 like any other bad Host,
  // instead of Node's built-in 400.
  const server = createServer({ requireHostHeader: false }, (req, res) => {
    handler(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  const tries = opts.port === 0 || opts.strictPort ? 1 : MAX_PORT_TRIES;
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
