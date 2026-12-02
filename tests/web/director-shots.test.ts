// Director_Mode shot list, timing and poses (task 20.1).
// **Validates: Requirements 17.2, 17.6, 17.7**
import { describe, expect, it } from "vitest";
import type { VillageViewModel } from "@core/view";
import { MOVE_MS, SHOT_MS, SHOT_ORDER, directorFrame, directorShots, directorTotalMs, drift, isDirectorStartKey, orbitPose, type Pose } from "../../src/web/scene/director";
import { tileToWorld } from "../../src/web/scene/tiles";

function view(opts: { sick?: string[]; freed?: string[] } = {}): VillageViewModel {
  const citizens = [
    { path: "a/1.ts", districtId: "a", tile: { q: 3, r: 0 } },
    { path: "a/2.ts", districtId: "a", tile: { q: 4, r: 0 } },
    { path: "a/3.ts", districtId: "a", tile: { q: 4, r: -1 } },
    { path: "b/1.ts", districtId: "b", tile: { q: -3, r: 2 } },
    { path: "b/2.ts", districtId: "b", tile: { q: -4, r: 2 } },
    { path: "c/1.ts", districtId: "c", tile: { q: 0, r: -4 } },
  ].map((c) => ({ ...c, face: opts.sick?.includes(c.path) ? "sick" : "happy" }));
  const districts = ["a", "b", "c"].map((id) => ({
    id,
    citizenPaths: citizens.filter((c) => c.districtId === id).map((c) => c.path),
    lanterns: opts.freed?.includes(id) ?? false,
  }));
  return { citizens, districts, tombstones: [] } as unknown as VillageViewModel;
}

const target = (shots: ReturnType<typeof directorShots>, kind: string) => shots.find((s) => s.kind === kind)!.pose.target;
const at = (q: number, r: number) => {
  const [x, z] = tileToWorld({ q, r });
  return [x, 0, z];
};

describe("director shots", () => {
  it("plays wide, castle, sick, freed, finale in order with fixed durations (the orb shot of task 23.27 only plays in the Cursed view: tests/web/extras-2327.test.ts)", () => {
    const shots = directorShots(view(), 60);
    expect(shots.map((s) => s.kind)).toEqual(SHOT_ORDER.filter((k) => k !== "orb"));
    expect(shots.map((s) => s.durationMs)).toEqual([4500, 4000, 4500, 4000, 5000]);
    expect(directorTotalMs(shots)).toBe(22_000);
    for (const s of shots) expect(s.durationMs).toBeGreaterThan(MOVE_MS);
  });

  it("targets sick houses and the freed district from the view model", () => {
    const shots = directorShots(view({ sick: ["b/1.ts"], freed: ["c"] }), 60);
    expect(target(shots, "sick")).toEqual(at(-3, 2));
    expect(target(shots, "freed")).toEqual(at(0, -4));
    expect(shots.every((s) => !s.fallback)).toBe(true);
    expect(target(shots, "castle")).toEqual([0, 1.5, 0]);
  });

  it("falls back to the largest districts when the view shows no sickness or freed district (cozy)", () => {
    const shots = directorShots(view(), 60);
    const [ax, az] = [[3, 0], [4, 0], [4, -1]].map(([q, r]) => tileToWorld({ q: q!, r: r! })).reduce((s, p) => [s[0]! + p[0] / 3, s[1]! + p[1] / 3], [0, 0]);
    expect(target(shots, "sick")[0]).toBeCloseTo(ax!);
    expect(target(shots, "sick")[2]).toBeCloseTo(az!);
    // Freed falls back to the next largest district, so the two close-ups differ.
    expect(target(shots, "freed")[0]).toBeCloseTo((tileToWorld({ q: -3, r: 2 })[0] + tileToWorld({ q: -4, r: 2 })[0]) / 2);
    expect(shots.filter((s) => s.fallback).map((s) => s.kind)).toEqual(["sick", "freed"]);
  });

  it("frames the castle when there are no citizens", () => {
    const empty = { citizens: [], districts: [], tombstones: [] } as unknown as VillageViewModel;
    const shots = directorShots(empty, 40);
    expect(target(shots, "sick")).toEqual([0, 0, 0]);
    expect(target(shots, "freed")).toEqual([0, 0, 0]);
  });

  it("orbitPose keeps the distance and drift keeps target and height", () => {
    const p = orbitPose([1, 2, 3], 10, 0.7, 0.5);
    expect(Math.hypot(p.position[0] - 1, p.position[1] - 2, p.position[2] - 3)).toBeCloseTo(10);
    const d = drift(p, 0.4);
    expect(d.target).toEqual(p.target);
    expect(d.position[1]).toBe(p.position[1]);
    expect(Math.hypot(d.position[0] - 1, d.position[2] - 3)).toBeCloseTo(Math.hypot(p.position[0] - 1, p.position[2] - 3));
  });
});

describe("directorFrame", () => {
  const start: Pose = { position: [5, 5, 5], target: [0, 0, 0] };
  const shots = directorShots(view({ sick: ["a/1.ts"] }), 60);

  it("glides from the starting camera, then reaches each shot framing", () => {
    expect(directorFrame(shots, start, 0, false).pose).toEqual(start);
    const settled = directorFrame(shots, start, MOVE_MS, false);
    expect(settled.index).toBe(0);
    expect(settled.pose.position[1]).toBeCloseTo(shots[0]!.pose.position[1]);
    expect(directorFrame(shots, start, SHOT_MS.wide + 1, false).index).toBe(1);
  });

  it("cuts to each shot and holds still under reduced motion", () => {
    expect(directorFrame(shots, start, 0, true).pose).toEqual(shots[0]!.pose);
    expect(directorFrame(shots, start, SHOT_MS.wide - 1, true).pose).toEqual(shots[0]!.pose);
    expect(directorFrame(shots, start, SHOT_MS.wide, true).pose).toEqual(shots[1]!.pose);
  });

  it("is done after the last shot", () => {
    const end = directorFrame(shots, start, directorTotalMs(shots), false);
    expect(end).toMatchObject({ done: true, index: 5 });
    expect(directorFrame(shots, start, directorTotalMs(shots) - 1, false).done).toBe(false);
  });
});

describe("isDirectorStartKey", () => {
  const key = (over: Partial<KeyboardEvent> & { target?: unknown } = {}) =>
    ({ key: "d", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false, target: { tagName: "BODY" }, ...over }) as KeyboardEvent;
  it("accepts plain D and rejects modifiers, repeats and form fields", () => {
    expect(isDirectorStartKey(key())).toBe(true);
    expect(isDirectorStartKey(key({ key: "D" }))).toBe(true);
    for (const m of ["altKey", "ctrlKey", "metaKey", "shiftKey", "repeat"] as const) expect(isDirectorStartKey(key({ [m]: true }))).toBe(false);
    for (const tagName of ["INPUT", "SELECT", "TEXTAREA"]) expect(isDirectorStartKey(key({ target: { tagName } as unknown as EventTarget }))).toBe(false);
    expect(isDirectorStartKey(key({ target: { tagName: "DIV", isContentEditable: true } as unknown as EventTarget }))).toBe(false);
    expect(isDirectorStartKey(key({ key: "e" }))).toBe(false);
  });
});
