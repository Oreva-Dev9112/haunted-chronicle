import { describe, expect, it } from "vitest";
import { buildImportEdges, loadAliasConfig } from "../../src/server/scanner/imports";

async function edgesFor(
  files: Record<string, string>,
  tsconfig?: string,
): Promise<Array<{ from: string; to: string }>> {
  const read = async (p: string) => (p === "tsconfig.json" ? tsconfig : files[p]);
  const aliases = await loadAliasConfig(read);
  return buildImportEdges(Object.keys(files), read, aliases);
}

describe("path alias imports", () => {
  it("resolves @/* mapped to ./src/*", async () => {
    const edges = await edgesFor(
      {
        "src/app.ts": `import B from "@/components/Button"; import r from "react";`,
        "src/components/Button.tsx": "export default 1",
      },
      `{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}`,
    );
    expect(edges).toEqual([{ from: "src/app.ts", to: "src/components/Button.tsx" }]);
  });

  it("resolves @core/* mapped to src/core/* with baseUrl and index files", async () => {
    const edges = await edgesFor(
      {
        "src/web/a.ts": `import "@core/types"; import "@core/util";`,
        "src/core/types.ts": "",
        "src/core/util/index.ts": "",
      },
      `{"compilerOptions":{"baseUrl":".","paths":{"@core/*":["src/core/*"]}}}`,
    );
    expect(edges).toEqual([
      { from: "src/web/a.ts", to: "src/core/types.ts" },
      { from: "src/web/a.ts", to: "src/core/util/index.ts" },
    ]);
  });

  it("tolerates comments and trailing commas, uses first resolving target", async () => {
    const edges = await edgesFor(
      {
        "src/a.ts": `import "~/x"; import "exact";`,
        "lib/x.ts": "",
        "src/e.ts": "",
      },
      `{
        // comment
        "compilerOptions": {
          /* block */ "baseUrl": "./",
          "paths": {
            "~/*": ["missing/*", "lib/*",], // trailing
            "exact": ["src/e.ts",],
            "url": ["http://x/*"],
          },
        },
      }`,
    );
    expect(edges).toEqual([
      { from: "src/a.ts", to: "lib/x.ts" },
      { from: "src/a.ts", to: "src/e.ts" },
    ]);
  });

  it("gives no alias edges without a tsconfig or with an unparseable one", async () => {
    const files = { "src/a.ts": `import "@/b"`, "src/b.ts": "" };
    expect(await edgesFor(files)).toEqual([]);
    expect(await edgesFor(files, "{ not json")).toEqual([]);
  });

  it("gives no edge for a missing target or one escaping the project root", async () => {
    const edges = await edgesFor(
      { "src/a.ts": `import "@/nope"; import "@up/x";`, "src/b.ts": "" },
      `{"compilerOptions":{"paths":{"@/*":["./src/*"],"@up/*":["../*"]}}}`,
    );
    expect(edges).toEqual([]);
  });
});
