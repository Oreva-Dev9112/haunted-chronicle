import { describe, expect, it } from "vitest";
import { buildImportEdges, resolveSpecifier } from "../../src/server/scanner/imports";

describe("import graph extraction", () => {
  const sources: Record<string, string> = {
    "src/a.ts": `import { b } from "./b.js";\nexport * from "./util";\nimport x from "lodash";\nimport("./dyn");\nimport "./missing";`,
    "src/b.ts": `export const b = 1;`,
    "src/util/index.ts": `export {};`,
    "src/dyn.ts": ``,
    "src/bad.js": `import { from "./b`,
    "src/c.tsx": `import "../src/b"; import "./a"; import "./a";`,
    "README.md": `import "./a"`,
  };
  const paths = Object.keys(sources);
  const read = async (p: string) => sources[p];

  it("keeps resolvable static imports/re-exports, sorted, deduplicated", async () => {
    expect(await buildImportEdges(paths, read)).toEqual([
      { from: "src/a.ts", to: "src/b.ts" },
      { from: "src/a.ts", to: "src/util/index.ts" },
      { from: "src/c.tsx", to: "src/a.ts" },
      { from: "src/c.tsx", to: "src/b.ts" },
    ]);
  });

  it("gives unparseable files no edges", async () => {
    const edges = await buildImportEdges(paths, read);
    expect(edges.some((e) => e.from === "src/bad.js")).toBe(false);
  });

  it("does not resolve bare specifiers or escapes above the root", () => {
    const set = new Set(["a.ts", "b.ts"]);
    expect(resolveSpecifier("a.ts", "b", set)).toBeNull();
    expect(resolveSpecifier("a.ts", "../b", set)).toBeNull();
    expect(resolveSpecifier("a.ts", "./b", set)).toBe("b.ts");
  });
});
