import { describe, expect, it } from "vitest";
import { deriveWorldState } from "@core/world";
import { cozyView, type VillageViewModel } from "@core/view";
import { pathPolyline, tileWorld, WATER_RING_WIDTH, islandRadiusFor } from "@core/scenery";
import type { Snapshot } from "@core/types";
import { MIN_HOUSE_HEIGHT } from "../../src/web/scene/sceneMath";
import { REFERENCE_FOV, fitCamera } from "../../src/web/scene/camera";
import {
  DOOR_FADE_MS,
  GATHER_MS,
  HOUSE_FOOTPRINT,
  INITIAL_MOTION,
  RING_RADIUS,
  SHIVER_AMPLITUDE,
  citizenMood,
  citizenPose,
  citizensWalk,
  detectFreed,
  districtGathering,
  linePoints,
  nextMotionState,
  villagerHeight,
  villagerLayout,
  walkNetwork,
  worldToTile,
  type CitizenRoute,
  type MotionState,
} from "../../src/web/scene/walking";
import { deriveVillagePaths } from "@core/scenery";

function village(files: number, folders: number): VillageViewModel {
  const snapshot: Snapshot = {
    projectName: "p",
    files: Array.from({ length: files }, (_, i) => ({ path: `src/f${i % folders}/file${i}.ts` })),
    omittedFileCount: 0,
    importEdges: [],
    tasks: [],
    testFailures: [],
    secretFindings: [],
  };
  return cozyView(deriveWorldState(snapshot, null, { nowMs: 0 }).world);
}

const small = village(24, 3);
const big = village(180, 9);
const dist = (a: readonly [number, number], b: readonly [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const pose = (route: CitizenRoute, st: MotionState, t: number, reduced = false) => ({ ...citizenPose(route, st, t, reduced) });
const fromDoor = (route: CitizenRoute, p: { x: number; z: number }) => dist([p.x, p.z], route.door);

describe("citizen routes", () => {
  for (const [name, view] of [["24 files", small], ["180 files", big]] as const) {
    it(`stay on the district's ring and paths, inside the district and clear of every house (${name})`, () => {
      const net = walkNetwork(view);
      const houses = view.citizens.map((c) => tileWorld(c.tile));
      const tileByPath = new Map(view.citizens.map((c) => [c.path, c.tile]));
      const paths = deriveVillagePaths(
        view.districts.map((d) => ({ id: d.id, seedAnchor: d.seedAnchor, citizenTiles: d.citizenPaths.map((p) => tileByPath.get(p)!) })),
      );
      let lanePoints = 0;
      for (const c of view.citizens) {
        const route = net.routes.get(c.path)!;
        const tiles = new Set(net.districtTiles.get(c.districtId)!.map((t) => `${t.q},${t.r}`));
        const lines = paths.filter((p) => p.districtId === c.districtId).map((p) => pathPolyline(p));
        for (const line of route.out) {
          const pts = linePoints(line);
          pts.forEach((p, i) => {
            expect(tiles.has(`${worldToTile(p[0], p[1]).q},${worldToTile(p[0], p[1]).r}`)).toBe(true);
            for (const h of houses) if (dist(p, h) < HOUSE_FOOTPRINT - 1e-9) expect(dist(p, h)).toBeGreaterThanOrEqual(HOUSE_FOOTPRINT);
            if (i === 0) return expect(dist(p, route.door)).toBeLessThan(1e-9);
            const onRing = Math.abs(dist(p, route.centre) - RING_RADIUS) < 1e-6;
            const onLane = lines.some((l) => l.some((q, k) => k > 0 && segDist(p, l[k - 1]!, q) < 1e-6));
            if (onLane && !onRing) lanePoints++;
            expect(onRing || onLane).toBe(true);
          });
        }
        // Moving poses (chords between points included) never enter a house either.
        const nearby = houses.filter((h) => dist(h, route.centre) < 4);
        for (let t = 0; t < 30000; t += 300) {
          const p = pose(route, INITIAL_MOTION, t);
          for (const h of nearby) if (dist([p.x, p.z], h) <= HOUSE_FOOTPRINT - 0.02) expect(dist([p.x, p.z], h)).toBeGreaterThan(HOUSE_FOOTPRINT - 0.02);
        }
      }
      expect(lanePoints).toBeGreaterThan(0);
    }, 60000);
  }

  it("are deterministic", () => {
    const a = walkNetwork(small);
    const b = walkNetwork(small);
    for (const c of small.citizens)
      for (const t of [0, 1234, 98765]) expect(pose(a.routes.get(c.path)!, INITIAL_MOTION, t)).toEqual(pose(b.routes.get(c.path)!, INITIAL_MOTION, t));
  });

  it("give every citizen its own speed and phase, so no two move in sync", () => {
    const net = walkNetwork(big);
    const routes = big.citizens.map((c) => net.routes.get(c.path)!);
    expect(new Set(routes.map((r) => r.speed.toFixed(6))).size).toBe(routes.length);
    // Over a 20 s window, the moving/paused pattern of any two citizens differs at some sample.
    const pattern = (r: CitizenRoute) =>
      Array.from({ length: 80 }, (_, i) => {
        const a = pose(r, INITIAL_MOTION, i * 250);
        const b = pose(r, INITIAL_MOTION, i * 250 + 60);
        return Math.hypot(a.x - b.x, a.z - b.z) > 1e-4 ? "m" : "p";
      }).join("");
    const seen = routes.slice(0, 40).map(pattern);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("walk, pause and turn", () => {
    const route = walkNetwork(small).routes.get(small.citizens[0]!.path)!;
    let moved = false;
    let turnedWhilePaused = false;
    for (let t = 0; t < route.period * 1000; t += 100) {
      const a = pose(route, INITIAL_MOTION, t);
      const b = pose(route, INITIAL_MOTION, t + 100);
      const step = Math.hypot(a.x - b.x, a.z - b.z);
      if (step > 0.01) moved = true;
      if (step < 1e-9 && Math.abs(a.heading - b.heading) > 0.01) turnedWhilePaused = true;
    }
    expect(moved).toBe(true);
    expect(turnedWhilePaused).toBe(true);
  });
});

describe("moods", () => {
  const net = walkNetwork(small);
  const route = net.routes.get(small.citizens[3]!.path)!;
  // A moment when the citizen is well out on a stroll.
  let far = 0;
  for (let t = 0; t < route.period * 1000; t += 100) if (fromDoor(route, pose(route, INITIAL_MOTION, t)) > fromDoor(route, pose(route, INITIAL_MOTION, far))) far = t;

  it("come from the view model: sick, dark huddles, everyone else (and all of Cozy) strolls", () => {
    expect(citizenMood({ face: "sick" }, { dark: true })).toBe("sick");
    expect(citizenMood({ face: "happy" }, { dark: true })).toBe("huddle");
    expect(citizenMood({ face: "happy" }, { dark: false })).toBe("stroll");
    for (const c of small.citizens) expect(citizenMood(c, small.districts.find((d) => d.id === c.districtId))).toBe("stroll");
  });

  it("dark: hurries home, then huddles at the door with a small bounded shiver and glances around", () => {
    const st = nextMotionState(route, INITIAL_MOTION, "huddle", far);
    const settled = far + 8000;
    const xs: number[] = [];
    let looked = 0;
    for (let t = settled; t < settled + 3000; t += 37) {
      const p = pose(route, st, t);
      expect(fromDoor(route, p)).toBeLessThanOrEqual(SHIVER_AMPLITUDE * Math.SQRT2 + 1e-9);
      xs.push(p.x);
      looked = Math.max(looked, Math.abs(p.look));
    }
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(SHIVER_AMPLITUDE * 0.3);
    expect(looked).toBeGreaterThan(0.3);
  });

  it("sick: limps home slower than a healthy walk, goes inside, and comes back out when healed", () => {
    const st = nextMotionState(route, INITIAL_MOTION, "sick", far);
    expect(st.home).not.toBeNull();
    let arrive = far;
    while (fromDoor(route, pose(route, st, arrive)) > 1e-6) arrive += 50;
    const avg = st.home!.length / ((arrive - far) / 1000);
    expect(avg).toBeLessThan(route.speed * 0.6);
    expect(pose(route, st, arrive + DOOR_FADE_MS + 100).visible).toBe(false);
    expect(pose(route, st, arrive + 60000).visible).toBe(false);
    const healedAt = arrive + 10000;
    const healed = nextMotionState(route, st, "stroll", healedAt);
    expect(healed.inside).toBe(true);
    const emerging = pose(route, healed, healedAt + DOOR_FADE_MS / 2);
    expect(emerging.visible).toBe(true);
    expect(emerging.scale).toBeLessThan(1);
    let away = false;
    for (let t = healedAt + DOOR_FADE_MS; t < healedAt + DOOR_FADE_MS + 2 * route.period * 1000; t += 200) if (fromDoor(route, pose(route, healed, t)) > 0.3) away = true;
    expect(away).toBe(true);
  });

  it("reduced motion: stands still at the door; a sick citizen is simply inside", () => {
    const a = pose(route, INITIAL_MOTION, far, true);
    const b = pose(route, INITIAL_MOTION, far + 777, true);
    expect(a).toEqual(b);
    expect([a.x, a.z]).toEqual(route.door);
    expect(a.bob).toBe(0);
    const huddle = nextMotionState(route, INITIAL_MOTION, "huddle", far);
    expect(pose(route, huddle, far + 9000, true)).toEqual(a);
    const sick = nextMotionState(route, INITIAL_MOTION, "sick", far);
    expect(pose(route, sick, far + 1, true).visible).toBe(false);
  });

  it("still walk on the low tier", () => {
    for (const tier of ["high", "medium", "low", "off"] as const) {
      expect(citizensWalk(tier, false)).toBe(true);
      expect(citizensWalk(tier, true)).toBe(false);
    }
  });
});

describe("freed gathering", () => {
  it("is detected only when a Cursed district lights its lanterns", () => {
    const off = { ...small, mode: "cursed" as const, districts: small.districts.map((d) => ({ ...d, lanterns: false })) };
    const on = { ...off, districts: off.districts.map((d, i) => ({ ...d, lanterns: i === 1 })) };
    expect(detectFreed(off, on)).toEqual([small.districts[1]!.id]);
    expect(detectFreed(on, on)).toEqual([]);
    expect(detectFreed({ ...off, mode: "cozy" }, on)).toEqual([]);
    expect(detectFreed(null, on)).toEqual([]);
  });

  it("brings the citizens to the lantern for a few seconds, bouncing, then they stroll again", () => {
    const net = walkNetwork(small);
    const district = small.districts[0]!;
    const plans = districtGathering(net, small, district.id);
    expect(plans.size).toBe(district.citizenPaths.length);
    let reached = 0;
    for (const [path, plan] of plans) {
      const route = net.routes.get(path)!;
      const lantern = plan.lantern;
      const spot = linePoints(plan.line).at(-1)!;
      const t0 = 5000;
      const st = nextMotionState(route, INITIAL_MOTION, "stroll", t0, plan);
      let near = 0;
      let longest = 0;
      let bounced = false;
      let lastNear = t0;
      for (let t = t0; t < t0 + 60000; t += 100) {
        const p = pose(route, st, t);
        if (dist([p.x, p.z], spot) < 0.05) {
          near += 100;
          lastNear = t;
          if (p.bob > 0.02) bounced = true;
        } else {
          if (near > longest) longest = near;
          near = 0;
        }
      }
      if (near > longest) longest = near;
      if (plan.line.length > 0 && dist(spot, lantern) < 0.75) {
        reached++;
        expect(longest).toBeGreaterThanOrEqual(GATHER_MS - 200);
        expect(longest).toBeLessThanOrEqual(GATHER_MS + 6000);
        expect(bounced).toBe(true);
        let strolls = false;
        for (let t = lastNear + 100; t < lastNear + 40000 && !strolls; t += 200) {
          const p = pose(route, st, t);
          strolls = fromDoor(route, p) > 0.3 && dist([p.x, p.z], spot) > 0.3;
        }
        expect(strolls).toBe(true);
      }
    }
    expect(reached).toBeGreaterThan(plans.size / 2);
  });
});

describe("villager size", () => {
  it("is 40% to 55% of the lowest house for any camera distance", () => {
    for (const d of [0, 5, 20, 40, 80, 500, Number.NaN]) {
      const h = villagerHeight(d);
      expect(h).toBeGreaterThanOrEqual(0.4 * MIN_HOUSE_HEIGHT);
      expect(h).toBeLessThanOrEqual(0.55 * MIN_HOUSE_HEIGHT);
      const l = villagerLayout(h);
      expect(l.faceY + l.faceSize / 2).toBeCloseTo(h, 9);
      expect(l.bodyY + l.bodyHalfHeight).toBeGreaterThan(l.faceY - l.faceSize / 2);
    }
  });

  it("is clearly visible (more than a dot) in the default wide view of a 180-file village", () => {
    const fit = fitCamera(islandRadiusFor(180, 0) + WATER_RING_WIDTH - 0.5, REFERENCE_FOV, 1.6);
    const h = villagerHeight(fit.distance);
    const pixels = (h / (2 * fit.distance * Math.tan((REFERENCE_FOV * Math.PI) / 360))) * 1080;
    expect(pixels).toBeGreaterThanOrEqual(10);
  });
});

function segDist(p: readonly [number, number], a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2));
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dz * t));
}
