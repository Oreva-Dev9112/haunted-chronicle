import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { findSecrets } from "../../src/core/secrets";

// Feature: haunted-chronicle, Property 18: Secret value redaction
// For all generated files containing a matched secret pattern, the resulting
// SecretFinding and the Snapshot as a whole contain no occurrence of the matched
// secret value, only the pattern name and line number.
// **Validates: Requirements 11.2**

const alnum = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const chars = (set: string, min: number, max: number) =>
  fc
    .array(fc.constantFrom(...set.split("")), { minLength: min, maxLength: max })
    .map((a) => a.join(""));

// Secret values carry a unique marker so they cannot collide with other output text.
const marker = "Zq9Xv7";
const secretArb = fc.oneof(
  chars("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", 16, 16).map((s) => ({
    value: `AKIA${s}`,
    line: (v: string) => `key = ${v}`,
  })),
  chars(alnum, 30, 40).map((s) => ({
    value: `ghp_${marker}${s}`,
    line: (v: string) => `const t = "${v}";`,
  })),
  chars(alnum, 24, 40).map((s) => ({
    value: `${marker}${s}`,
    line: (v: string) => `const password = "${v}";`,
  })),
);

const filler = fc.array(
  fc.stringMatching(/^[a-z ;(){}=]{0,30}$/),
  { maxLength: 6 },
);

describe("Property 18: secret value redaction", () => {
  it("never leaks the matched value in findings or serialized output", () => {
    fc.assert(
      fc.property(secretArb, filler, filler, (secret, before, after) => {
        const lines = [...before, secret.line(secret.value), ...after];
        const findings = findSecrets("src/a.ts", lines.join("\n"));
        expect(findings.length).toBeGreaterThan(0);
        expect(findings.some((f) => f.line === before.length + 1)).toBe(true);
        const serialized = JSON.stringify({ findings, snapshot: { secrets: findings } });
        expect(serialized.includes(secret.value)).toBe(false);
        for (const f of findings) {
          expect(Object.keys(f).sort()).toEqual(["line", "path", "pattern"]);
        }
      }),
      { numRuns: 200 },
    );
  });
});
