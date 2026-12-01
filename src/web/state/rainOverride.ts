// Checking aid (task 23.18): `?rain=0..1` overrides the local rain strength on localhost only. It is never
// saved, never sent to the server, and the hosted demo build does not contain it (`__HC_DEMO__` is a
// build-time constant, true only in vite.config.demo.ts, so the parser below is dropped from that bundle).
// Pure and free of clocks.

declare const __HC_DEMO__: boolean | undefined;

const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * The override in 0..1 from a query string, or null. Only `localhost`, `127.0.0.1` and `[::1]` count.
 * Values outside 0..1 are clamped; a missing, empty or non-numeric value is ignored.
 */
export function parseRainOverride(search: string, hostname: string): number | null {
  if (!LOCAL_HOSTS.has(hostname)) return null;
  const raw = new URLSearchParams(search).get("rain");
  if (raw === null || raw.trim() === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.min(1, Math.max(0, n));
}

/** The override for the current page, or null (always null in the demo build and outside a browser). */
export function readRainOverride(): number | null {
  if (typeof __HC_DEMO__ !== "undefined" && __HC_DEMO__) return null;
  if (typeof location === "undefined") return null;
  return parseRainOverride(location.search, location.hostname);
}
