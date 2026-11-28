import { posix } from "node:path";
import fc from "fast-check";
import { describe, it } from "vitest";
import { expect } from "vitest";
import { buildImportEdges } from "../../src/server/scanner/imports";

// Feature: haunted-chronicle, Property 19: Import edge extraction correctness
// For all generated modules with a known set of resolvable and unresolvable import specifiers,
// the extracted importEdges equal exactly the resolvable set, sorted by path.
// **Validates: Requirements 3.2, 3.3, 3.5**

const pool = [
  "src/a.ts",
  "src/b.tsx",
  "src/c.js",
  "src/d.jsx",
  "src/lib/e.ts",
  "src/lib/f.ts",
  "src/lib/deep/g.ts",
  "tools/h.ts",
];

type Form = "import" | "reexport" | "star" | "dynamic";
const staticForms: Form[] = ["import", "reexport", "star"];

function specFor(from: string, to: string): string {
  let rel = posix.relative(posix.dirname(from), to);
  if (!rel.startsWith(".")) rel = `./${rel}`;
  // Extensionless form is resolvable for every pool file.
  return rel.replace(/\.(ts|tsx|js|jsx)$/, "");
}

function statement(form: Form, spec: string): string {
  switch (form) {
    case "import":
      return `import { x } from ${JSON.stringify(spec)};`;
    case "reexport":
      return `export { y } from ${JSON.stringify(spec)};`;
    case "star":
      return `export * from ${JSON.stringify(spec)};`;
    case "dynamic":
      return `import(${JSON.stringify(spec)});`;
  }
}

const unresolvable = ["lodash", "react", "node:fs", "./does-not-exist", "../../../outside"];

const moduleSet = fc
  .uniqueArray(fc.constantFrom(...pool), { minLength: 1, maxLength: pool.length })
  .chain((files) =>
    fc
      .tuple(
        ...files.map((from) =>
          fc.record({
            targets: fc.array(
              fc.record({
                to: fc.constantFrom(...files),
                form: fc.constantFrom(...staticForms),
              }),
              { maxLength: 6 },
            ),
            dynamicTargets: fc.array(fc.constantFrom(...files), { maxLength: 2 }),
            noise: fc.array(fc.constantFrom(...unresolvable), { maxLength: 3 }),
          }),
        ),
      )
      .map((specs) => ({ files, specs })),
  );

describe("Property 19: import edge extraction correctness", () => {
  it("extracted edges equal exactly the resolvable static set, sorted by path", async () => {
    await fc.assert(
      fc.asyncProperty(moduleSet, async ({ files, specs }) => {
        const sources: Record<string, string> = {};
        const expected = new Set<string>();
        files.forEach((from, i) => {
          const s = specs[i];
          const lines: string[] = [];
          for (const t of s.targets) {
            lines.push(statement(t.form, specFor(from, t.to)));
            if (t.to !== from) expected.add(`${from}\0${t.to}`);
          }
          for (const d of s.dynamicTargets) lines.push(statement("dynamic", specFor(from, d)));
          for (const n of s.noise) lines.push(statement("import", n));
          sources[from] = lines.join("\n");
        });
        const expectedEdges = [...expected]
          .map((k) => {
            const [from, to] = k.split("\0");
            return { from, to };
          })
          .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0));

        const edges = await buildImportEdges(files, async (p) => sources[p]);
        expect(edges).toEqual(expectedEdges);
      }),
      { numRuns: 150 },
    );
  });
});
