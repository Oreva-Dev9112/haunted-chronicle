// Short human text for the cards of dead files (task 23.25). Pure and deterministic: no clock, no locale.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const plural = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? "" : "s"}`;

/**
 * How long a file lived: "3 days", "2 hours", "45 minutes", "less than a minute". The largest whole unit,
 * rounded down. A death before the first sighting (or a non-finite time) counts as no time at all.
 */
export function lifetime(firstSeenAtMs: number, diedAtMs: number): string {
  const ms = diedAtMs - firstSeenAtMs;
  if (!Number.isFinite(ms) || ms < MINUTE) return "less than a minute";
  if (ms < HOUR) return plural(Math.floor(ms / MINUTE), "minute");
  if (ms < DAY) return plural(Math.floor(ms / HOUR), "hour");
  return plural(Math.floor(ms / DAY), "day");
}

/** "340 bytes", "1 byte", "1.2 KB", "3 KB", "1.5 MB". One decimal, and no trailing ".0". */
export function formatSize(bytes: number): string {
  const n = Number.isFinite(bytes) && bytes > 0 ? Math.floor(bytes) : 0;
  if (n < 1024) return plural(n, "byte");
  const fmt = (v: number): string => {
    const s = v.toFixed(1);
    return s.endsWith(".0") ? s.slice(0, -2) : s;
  };
  const kb = n / 1024;
  if (Number(kb.toFixed(1)) < 1024) return `${fmt(kb)} KB`;
  const mb = kb / 1024;
  return `${fmt(mb)} MB`;
}
