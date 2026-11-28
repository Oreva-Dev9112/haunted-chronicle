import type { SecretFinding } from "./types";

export const MAX_SECRET_SCAN_BYTES = 1024 * 1024;

interface SecretPattern {
  name: string;
  regex: RegExp;
}

/** Pattern order is the reporting order when one line matches several. */
export const SECRET_PATTERNS: readonly SecretPattern[] = [
  {
    name: "private-key-header",
    regex: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/,
  },
  {
    name: "api-key",
    regex:
      /\b(?:AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|xox[abprs]-[A-Za-z0-9-]{10,})(?![A-Za-z0-9])/,
  },
  {
    name: "token-assignment",
    regex:
      /\b\w*(?:token|secret|password|passwd|api[_-]?key)\w*["']?\s*[:=]\s*["'][A-Za-z0-9_\-+/=.]{16,}["']/i,
  },
];

/**
 * Finds secrets in text, one finding per (line, pattern). Lines are 1-based.
 * The matched value is never returned or stored.
 */
export function findSecrets(path: string, content: string): SecretFinding[] {
  const out: SecretFinding[] = [];
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]!;
    for (const p of SECRET_PATTERNS) {
      if (p.regex.test(text)) out.push({ path, line: i + 1, pattern: p.name });
    }
  }
  return out;
}
