import { describe, expect, it } from "vitest";
import { assetUrl } from "../../src/web/assets";

describe("assetUrl", () => {
  it("joins with exactly one slash", () => {
    for (const base of ["/sub/", "/sub"])
      for (const path of ["models/kit.glb", "/models/kit.glb"])
        expect(assetUrl(path, base)).toBe("/sub/models/kit.glb");
  });
  it("handles the root and relative bases", () => {
    expect(assetUrl("models/kit.glb", "/")).toBe("/models/kit.glb");
    expect(assetUrl("/models/kit.glb", "./")).toBe("./models/kit.glb");
  });
});
