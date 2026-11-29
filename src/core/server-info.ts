// Pure `.haunted/server.json` and `GET /__haunted_ping` contract, shared by the village server
// (`src/server/server-info.ts`), the MCP client (`src/mcp/client.ts`), and any other client.
// No I/O: callers read the file and do the HTTP request themselves.

export const APP_ID = "haunted-chronicle";
/** Server_Info_File location relative to the Project root. */
export const SERVER_INFO_FILE = ".haunted/server.json";
export const PING_PATH = "/__haunted_ping";

export interface ServerInfo {
  app: typeof APP_ID;
  pid: number;
  /** `null` while the owner is still starting (lock held, HTTP not bound yet). */
  port: number | null;
  /** Canonical (realpath) project root. */
  projectRoot: string;
  /** Wall-clock ms when the lock was taken; with `pid` it identifies the owner. */
  startedAt: number;
}

export interface PingReply {
  app: string;
  projectRoot: string;
  pid: number;
}

const isPort = (p: unknown): p is number => Number.isInteger(p) && (p as number) >= 1 && (p as number) <= 65535;

/** Validates parsed server.json content. Returns `undefined` for anything malformed. */
export function parseServerInfo(value: unknown): ServerInfo | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const v = value as Record<string, unknown>;
  if (v.app !== APP_ID) return undefined;
  if (!Number.isInteger(v.pid) || (v.pid as number) <= 0) return undefined;
  if (v.port !== null && !isPort(v.port)) return undefined;
  if (typeof v.projectRoot !== "string" || v.projectRoot.length === 0) return undefined;
  if (typeof v.startedAt !== "number" || !Number.isFinite(v.startedAt)) return undefined;
  return { app: APP_ID, pid: v.pid as number, port: v.port as number | null, projectRoot: v.projectRoot, startedAt: v.startedAt };
}

/** `parseServerInfo` on raw file text. Invalid JSON gives `undefined`. */
export function parseServerInfoText(raw: string): ServerInfo | undefined {
  try {
    return parseServerInfo(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

export function isPingReply(value: unknown): value is PingReply {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.app === "string" && typeof v.projectRoot === "string" && typeof v.pid === "number";
}

/** True when the ping reply identifies the village server of the canonical `projectRoot`. */
export function pingMatches(reply: PingReply | null, projectRoot: string): boolean {
  return reply !== null && reply.app === APP_ID && reply.projectRoot === projectRoot;
}

export function villageUrl(port: number): string {
  return `http://127.0.0.1:${port}/`;
}
