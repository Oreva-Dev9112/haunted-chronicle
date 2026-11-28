import { describe, expect, it } from "vitest";
import { assignTask } from "@core/tasks";

const files = ["package.json", "src/core/tasks.ts", "src/core/layout.ts", "src/web/app.tsx", "tests/a.test.ts"];

describe("assignTask", () => {
  it("assigns a file mention to its parent folder's district", () => {
    expect(assignTask("Implement src/core/tasks.ts", files)).toEqual({ districts: ["src/core"], castle: false });
  });
  it("assigns a folder mention to that folder", () => {
    expect(assignTask("Build `src/web/` UI", files)).toEqual({ districts: ["src/web"], castle: false });
  });
  it("assigns to several districts", () => {
    expect(assignTask("Wire src/core/tasks.ts and src/web/app.tsx", files).districts).toEqual(["src/core", "src/web"]);
  });
  it("goes to the castle when nothing exists", () => {
    expect(assignTask("Write docs", files)).toEqual({ districts: [], castle: true });
  });
  it("ignores non-existent paths", () => {
    expect(assignTask("Fix src/nope/x.ts and src/web/app.tsx", files)).toEqual({ districts: ["src/web"], castle: false });
    expect(assignTask("Fix src/nope/x.ts", files).castle).toBe(true);
  });
  it("does not match root file inside a longer path", () => {
    expect(assignTask("Edit sub/package.json", files).castle).toBe(true);
    expect(assignTask("Edit package.json.", files)).toEqual({ districts: ["."], castle: false });
  });
});
