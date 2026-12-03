// Castle focus for story entries (task 34.1).
// **Validates: Requirements 30.1, 30.2**
import { describe, expect, it } from "vitest";
import { CASTLE_TILE } from "@core/layout";
import type { ChronicleEntry } from "@core/types";
import { focusCitizenPathFor, focusTileFor } from "../../src/web/state/cameraFocus";

const view = {
  citizens: [{ path: "src/a.ts", tile: { q: 2, r: 1 } }],
  tombstones: [],
} as never;

const entry = (eventType: ChronicleEntry["eventType"], detail: string): ChronicleEntry => ({
  seq: 1,
  atMs: 1000,
  eventType,
  text: "Text",
  evidence: { path: "src/a.ts", detail },
  representedCount: 1,
});

describe("castle focus", () => {
  it.each([
    ["first_prompt", "the Castle: first prompt"],
    ["finished", "the Castle: declared finished"],
    ["first_prompt", "the Castle: first change, src/old.ts removed"],
  ] as const)("%s (%s) focuses the Castle tile and starts no glow", (type, detail) => {
    const e = entry(type, detail);
    expect(focusTileFor(e, view)).toEqual(CASTLE_TILE);
    expect(focusCitizenPathFor(e, view)).toBeNull();
  });

  it("a first-change JINX naming a real file focuses its house and glows", () => {
    const e = entry("first_prompt", "the Castle: first change");
    expect(focusTileFor(e, view)).toEqual({ q: 2, r: 1 });
    expect(focusCitizenPathFor(e, view)).toBe("src/a.ts");
  });

  it("other entries are unchanged", () => {
    const e = entry("citizen_sick", "sick");
    expect(focusTileFor(e, view)).toEqual({ q: 2, r: 1 });
    expect(focusCitizenPathFor(e, view)).toBe("src/a.ts");
  });
});
