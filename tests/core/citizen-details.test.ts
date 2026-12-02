// Hover-card data (task 23.25): citizen details, wire form, card text, and what the Cozy view may hold.
import { describe, expect, it } from "vitest";
import {
  citizenCardLines,
  citizenDetails,
  concealDetails,
  encodeDetails,
  parseDetails,
  secretGraveCardLines,
  tombstoneCardLines,
} from "../../src/core/details";
import type { Snapshot, Tombstone } from "../../src/core/types";
import { cozyView, cursedView } from "../../src/core/view";
import { deriveWorldState } from "../../src/core/world";

const snapshot: Snapshot = {
  projectName: "p",
  files: ["src/a.ts", "src/b.ts", "src/c.ts", "src/key.ts", "tests/a.test.ts", "tests/t2.test.ts", "src/lone.ts"].map((path) => ({ path })),
  omittedFileCount: 0,
  importEdges: [
    { from: "src/b.ts", to: "src/a.ts" },
    { from: "src/b.ts", to: "src/a.ts" },
    { from: "src/c.ts", to: "src/b.ts" },
    { from: "tests/a.test.ts", to: "src/a.ts" },
    { from: "tests/t2.test.ts", to: "src/lone.ts" },
    { from: "src/c.ts", to: "src/gone.ts" },
  ],
  tasks: [],
  testFailures: [
    { testFile: "tests/a.test.ts", message: "boom", stackFrames: [{ path: "src/a.ts", line: 12 }] },
    { testFile: "tests/t2.test.ts", message: "boom", stackFrames: [] },
  ],
  secretFindings: [
    { path: "src/key.ts", line: 9, pattern: "api-key" },
    { path: "src/key.ts", line: 3, pattern: "token-assignment" },
    { path: "src/key.ts", line: 3, pattern: "api-key" },
  ],
};
const world = (phase: "cozy" | "cursed") => ({ ...deriveWorldState(snapshot, null, { nowMs: 1 }).world, phase });

describe("citizenDetails", () => {
  const d = citizenDetails(snapshot, world("cursed"));

  it("counts resolved import edges once each", () => {
    expect(d["src/b.ts"]).toMatchObject({ imports: 1, importedBy: 1 });
    expect(d["src/a.ts"]).toMatchObject({ imports: 0, importedBy: 2 });
    expect(d["src/c.ts"]).toMatchObject({ imports: 1, importedBy: 0 }); // the edge to a missing file is not counted
  });

  it("names the failing test and its line for a source", () => {
    expect(d["src/a.ts"]!.sick).toEqual({ kind: "source", testFile: "tests/a.test.ts", line: 12 });
  });

  it("names the failing test file itself", () => {
    expect(d["tests/a.test.ts"]!.sick).toEqual({ kind: "test", testFile: "tests/a.test.ts" });
  });

  it("names the BFS parent of a file that caught it by import", () => {
    expect(d["src/b.ts"]!.sick).toEqual({ kind: "caught", from: "src/a.ts" });
    expect(d["src/c.ts"]!.sick).toEqual({ kind: "caught", from: "src/b.ts" });
  });

  it("names a source found by import with no line", () => {
    expect(d["src/lone.ts"]!.sick).toEqual({ kind: "source", testFile: "tests/t2.test.ts" });
  });

  it("lists secret lines only, sorted and unique", () => {
    expect(d["src/key.ts"]).toEqual({ imports: 0, importedBy: 0, secretLines: [3, 9] });
  });

  it("ignores the phase", () => {
    expect(citizenDetails(snapshot, world("cozy"))).toEqual(d);
  });
});

describe("wire form", () => {
  const w = world("cursed");
  const d = citizenDetails(snapshot, w);
  const wire = encodeDetails(d, w);

  it("round-trips through JSON and the parser", () => {
    expect(parseDetails(JSON.parse(JSON.stringify(wire)), w.citizens)).toEqual(d);
  });

  it("is compact for 250 files", () => {
    const files = Array.from({ length: 250 }, (_, i) => `src/dir${i % 10}/f${i}.ts`);
    const big: Snapshot = {
      ...snapshot,
      files: files.map((path) => ({ path })),
      importEdges: files.slice(1).map((from, i) => ({ from, to: files[i]! })),
      testFailures: [{ testFile: files[249]!, message: "x", stackFrames: [{ path: files[0]!, line: 4 }] }],
      secretFindings: [{ path: files[100]!, line: 7, pattern: "api-key" }],
    };
    const bw = deriveWorldState(big, null, { nowMs: 1 }).world;
    const text = JSON.stringify(encodeDetails(citizenDetails(big, bw), bw));
    expect(text.length).toBeLessThan(20_000);
  });

  it.each<[string, unknown]>([
    ["not an array", { a: 1 }],
    ["wrong length", wire.slice(1)],
    ["entry not an array", wire.map(() => 5)],
    ["entry of three", wire.map(() => [0, 0, null])],
    ["negative count", wire.map(() => [-1, 0])],
    ["fractional count", wire.map(() => [0.5, 0])],
    ["bad cause", wire.map(() => [0, 0, ["x", "f"], []])],
    ["cause without a string", wire.map(() => [0, 0, ["t", 4], []])],
    ["lines not numbers", wire.map(() => [0, 0, null, ["3"]])],
  ])("rejects %s", (_n, input) => {
    expect(parseDetails(input, w.citizens)).toBeNull();
  });
});

describe("citizenCardLines", () => {
  const cit = (path: string, extra: object = {}) => ({ path, name: "Cedric Juniper", redTint: false, gravestone: false, ...extra });
  const det = (extra: object = {}) => ({ imports: 3, importedBy: 2, ...extra });

  it("Cursed: healthy", () => {
    expect(citizenCardLines("cursed", cit("src/rain.ts"), det())).toEqual(["Cedric Juniper", "src/rain.ts", "Healthy", "Imports 3 · Imported by 2"]);
  });

  it("Cursed: sick source with a line, without a line, and the test itself", () => {
    const sick = cit("src/a.ts", { redTint: true });
    expect(citizenCardLines("cursed", sick, det({ sick: { kind: "source", testFile: "tests/a.test.ts", line: 12 } }))[2]).toBe("Sick: failing test tests/a.test.ts, line 12");
    expect(citizenCardLines("cursed", sick, det({ sick: { kind: "source", testFile: "tests/a.test.ts" } }))[2]).toBe("Sick: failing test tests/a.test.ts");
    expect(citizenCardLines("cursed", sick, det({ sick: { kind: "test", testFile: "tests/a.test.ts" } }))[2]).toBe("Sick: failing test tests/a.test.ts");
  });

  it("Cursed: sick by import names the basename of the file it caught it from", () => {
    expect(citizenCardLines("cursed", cit("src/b.ts", { redTint: true }), det({ sick: { kind: "caught", from: "src/deep/a.ts" } }))[2]).toBe("Sick: caught it from a.ts");
  });

  it("Cursed: secrets give line numbers only", () => {
    const k = cit("src/key.ts", { gravestone: true });
    expect(citizenCardLines("cursed", k, det({ secretLines: [3] }))[2]).toBe("Secret buried here, line 3");
    expect(citizenCardLines("cursed", k, det({ secretLines: [3, 9] }))[2]).toBe("Secret buried here, lines 3, 9");
    expect(citizenCardLines("cursed", k, det({ secretLines: [1, 2, 3, 4, 5, 6, 7] }))[2]).toBe("Secret buried here, lines 1, 2, 3, 4, 5 and 2 more");
  });

  it("Cursed: sick and secret both show, and missing details fall back to the flags", () => {
    const both = citizenCardLines("cursed", cit("a.ts", { redTint: true, gravestone: true }), det({ sick: { kind: "caught", from: "b.ts" }, secretLines: [4] }));
    expect(both.slice(2, 4)).toEqual(["Sick: caught it from b.ts", "Secret buried here, line 4"]);
    expect(citizenCardLines("cursed", cit("a.ts", { redTint: true, gravestone: true }), undefined)).toEqual(["Cedric Juniper", "a.ts", "Sick", "Secret buried here"]);
  });

  it("Cursed: details of a citizen the view does not show as sick or buried are not shown", () => {
    expect(citizenCardLines("cursed", cit("a.ts"), det({ sick: { kind: "test", testFile: "t" }, secretLines: [1] }))[2]).toBe("Healthy");
  });

  it("Cozy: always Healthy, with the counts, whatever the details say", () => {
    const lines = citizenCardLines("cozy", cit("src/a.ts", { redTint: true, gravestone: true }), det({ sick: { kind: "source", testFile: "t.test.ts", line: 2 }, secretLines: [3] }));
    expect(lines).toEqual(["Cedric Juniper", "src/a.ts", "Healthy", "Imports 3 · Imported by 2"]);
    expect(lines.join(" ")).not.toMatch(/sick|secret|failing|caught|buried/i);
  });
});

describe("what the Cozy view holds", () => {
  const w = world("cursed");
  const d = citizenDetails(snapshot, w);

  it("keeps import counts only", () => {
    expect(concealDetails(d)["src/a.ts"]).toEqual({ imports: 0, importedBy: 2 });
    const cozy = cozyView(w, "p", d);
    expect(JSON.stringify(cozy.details)).not.toMatch(/sick|secretLines|kind/);
    expect(cozy.details["src/a.ts"]).toEqual({ imports: 0, importedBy: 2 });
    expect(cursedView(w, "p", d).details["src/a.ts"]!.sick).toBeDefined();
  });

  it("counts Graves in the Cursed view only: dead files plus files with a secret", () => {
    const tomb: Tombstone = { path: "old.ts", tile: { q: 9, r: 9 }, diedAtEventSeq: 0, atMs: 1 };
    const withDead = { ...w, tombstones: [tomb] };
    expect(cursedView(withDead, "p").stats.graveCount).toBe(2); // old.ts and key.ts
    expect(cozyView(withDead, "p").stats.graveCount).toBeUndefined();
    expect(cozyView(withDead, "p").tombstones).toEqual([]);
  });
});

describe("tombstone and grave card text", () => {
  const t: Tombstone = { path: "src/rain.ts", tile: { q: 1, r: 1 }, diedAtEventSeq: 1, atMs: 10 * 86_400_000, firstSeenAtMs: 7 * 86_400_000, sizeBytes: 1229, importedByCount: 2 };
  const fmt = (at: number) => `at ${at}`;

  it("lists every fact and ends with the epitaph", () => {
    expect(tombstoneCardLines(t, 11 * 86_400_000, fmt)).toEqual([
      "Here lies rain.ts",
      `Died at ${t.atMs}`,
      "Lived 3 days",
      "Size 1.2 KB",
      "Imported by 2 files",
      "Dead, but not forgotten.",
    ]);
    expect(tombstoneCardLines({ ...t, importedByCount: 1 }, 0, fmt)).toContain("Imported by 1 file");
  });

  it("leaves out lines with no data", () => {
    const bare: Tombstone = { path: "rain.ts", tile: { q: 1, r: 1 }, diedAtEventSeq: 1, atMs: 5 };
    expect(tombstoneCardLines(bare, 6, fmt)).toEqual(["Here lies rain.ts", "Died at 5", "Dead, but not forgotten."]);
  });

  it("describes a secret grave by place only", () => {
    expect(secretGraveCardLines("src/key.ts", [3])).toEqual(["A secret lies buried here", "src/key.ts, line 3"]);
    expect(secretGraveCardLines("src/key.ts", [3, 9])).toEqual(["A secret lies buried here", "src/key.ts, lines 3, 9"]);
    expect(secretGraveCardLines("src/key.ts", [])).toEqual(["A secret lies buried here", "src/key.ts"]);
  });
});
