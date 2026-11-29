import { randomBytes, timingSafeEqual } from "node:crypto";

/** A fresh 128-bit token, hex encoded. One per server start; held in memory only. */
export function createToken(): string {
  return randomBytes(16).toString("hex");
}

/** Constant-time comparison. A missing or wrong-length candidate is false. */
export function tokenMatches(expected: string, candidate: string | undefined): boolean {
  if (typeof candidate !== "string") return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(candidate, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  '"': "&quot;",
  "'": "&#39;",
  "<": "&lt;",
  ">": "&gt;",
};

/** Puts the token into `index.html` as `<meta name="haunted-token">`, just after `<head>`. */
export function injectToken(html: string, token: string): string {
  const safe = token.replace(/[&"'<>]/g, (c) => ESCAPES[c]!);
  const meta = `<meta name="haunted-token" content="${safe}">`;
  const head = /<head[^>]*>/i.exec(html);
  if (!head) return meta + html;
  const at = head.index + head[0].length;
  return html.slice(0, at) + meta + html.slice(at);
}
