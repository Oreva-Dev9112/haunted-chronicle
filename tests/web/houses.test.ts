import { describe, expect, it } from "vitest";
import { buildHouseGroups, castlePlacement } from "../../src/web/scene/Houses";
import { CASTLE_TILE } from "../../src/core/layout";

const c = (path: string, seed: number, districtId: string, houseModel = 6) => ({
  path,
  seed,
  districtId,
  houseModel,
  tile: { q: seed, r: 0 },
});

describe("buildHouseGroups", () => {
  it("gives the lowest-seed citizen of a tests folder the watchtower and others homes", () => {
    const groups = buildHouseGroups({
      citizens: [c("tests/a.ts", 1, "tests", 7), c("tests/b.ts", 2, "tests", 8)] as never,
    });
    expect(groups.get(14)?.map((p) => p.path)).toEqual(["tests/a.ts"]);
    expect(groups.get(8)?.map((p) => p.path)).toEqual(["tests/b.ts"]);
  });

  it("places the Castle (model 22) at the centre tile", () => {
    expect(castlePlacement()).toEqual({ model: 22, tile: CASTLE_TILE });
  });
});
