import { describe, expect, it } from "vitest";
import { parseStateResponse } from "@core/api";
import { deriveProblems } from "@core/problems";
import { deriveWorldState } from "@core/world";
import type { Snapshot } from "@core/types";

const snapshot: Snapshot = {
  projectName: "p",
  files: [{ path: "src/a.ts" }, { path: "src/b.ts" }],
  omittedFileCount: 0,
  importEdges: [{ from: "src/b.ts", to: "src/a.ts" }],
  tasks: [{ specName: "s", line: 4, text: "do src/a.ts", done: false, optional: false }],
  testFailures: [],
  secretFindings: [{ path: "src/a.ts", line: 2, pattern: "token" }],
};

function validResponse() {
  const w0 = deriveWorldState(snapshot, null, { nowMs: 0 }).world;
  const next = { ...snapshot, files: [...snapshot.files, { path: "src/c.ts" }] };
  const world = deriveWorldState(next, w0, { nowMs: 10 }).world;
  return { snapshot: next, world, problems: deriveProblems(next, world), serverTimeMs: 10 };
}

describe("parseStateResponse", () => {
  it("accepts a real server reply, as a value or as JSON text", () => {
    const r = validResponse();
    expect(parseStateResponse(r)).toEqual({ response: r });
    expect(parseStateResponse(JSON.stringify(r))).toEqual({ response: r });
  });

  it("returns { error } naming the field and never throws on bad input", () => {
    const r = validResponse();
    const cases: [unknown, string][] = [
      ["{not json", "(root)"],
      [null, "(root)"],
      [[], "(root)"],
      [{ ...r, snapshot: undefined }, "snapshot"],
      [{ ...r, snapshot: { ...r.snapshot, files: [{ path: 3 }] } }, "snapshot.files[0].path"],
      [{ ...r, world: { ...r.world, phase: "spooky" } }, "world.phase"],
      [{ ...r, world: { ...r.world, citizens: [{ ...r.world.citizens[0], tile: null }] } }, "world.citizens[0].tile"],
      [{ ...r, problems: [{ kind: "secret", path: "a", line: -1, description: "d" }] }, "problems[0].line"],
      [{ ...r, problems: "none" }, "problems"],
      [{ ...r, serverTimeMs: "now" }, "serverTimeMs"],
    ];
    for (const [input, field] of cases) {
      const out = parseStateResponse(input);
      expect(out).toHaveProperty("error");
      expect((out as { error: string }).error).toContain(`"${field}"`);
    }
  });
});
