import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deriveWorldState } from "@core/world";
import { cozyView, type HouseState, type VillageViewModel } from "@core/view";
import { KIT, LANDMARK_MODELS } from "@core/kit";
import { CASTLE_TILE } from "@core/layout";
import { pathPolyline, tileWorld, WATER_RING_WIDTH, islandRadiusFor } from "@core/scenery";
import type { Snapshot } from "@core/types";
import { MIN_HOUSE_HEIGHT } from "../../src/web/scene/sceneMath";
import { REFERENCE_FOV, fitCamera } from "../../src/web/scene/camera";
import { buildHouseGroups } from "../../src/web/scene/Houses";
import { modelForHouseState } from "../../src/web/scene/HouseStates";
import {
  DOOR_ANGLE,
  DOOR_FADE_MS,
  GATHER_MS,
  INITIAL_MOTION,
  MODEL_FOOTPRINT,
  MODEL_HEIGHT,
  SHIVER_AMPLITUDE,
  WALKER_RADIUS,
  houseModels,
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

/** Folders named after landmarks, so the village has watchtowers, markets, churches and so on. */
const LANDMARK_FOLDERS = ["components", "tests", "server", "lib", "docs", "config", "data", "scripts", "misc"];
function landmarkVillage(files: number): VillageViewModel {
  const view = village(files, LANDMARK_FOLDERS.length);
  const rename = (p: string) => p.replace(/^src\/f(\d+)/, (_, i: string) => `src/${LANDMARK_FOLDERS[Number(i)]}`);
  const snapshot: Snapshot = {
    projectName: "p",
    files: view.citizens.map((c) => ({ path: rename(c.path) })),
    omittedFileCount: 0,
    importEdges: [],
    tasks: [],
    testFailures: [],
    secretFindings: [],
  };
  return cozyView(deriveWorldState(snapshot, null, { nowMs: 0 }).world);
}
/** Same village with scaffolds, half-built and broken houses mixed in (the cursed house states). */
const STATES: HouseState[] = ["normal", "scaffold", "halfBuilt", "broken"];
const withStates = (view: VillageViewModel): VillageViewModel => ({ ...view, citizens: view.citizens.map((c) => ({ ...c, houseState: STATES[c.seed % 4]! })) });

/** XZ footprint radius of every scene in the GLB: farthest vertex above the ground from the scene origin. */
function measureFootprints(): Map<number, number> {
  const buf = readFileSync(new URL("../../public/models/kit.glb", import.meta.url));
  const jsonLen = buf.readUInt32LE(12);
  type Node = { mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] };
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8")) as {
    scenes: { nodes: number[] }[];
    nodes: Node[];
    meshes: { primitives: { attributes: { POSITION: number } }[] }[];
    accessors: { bufferView: number; byteOffset?: number; count: number }[];
    bufferViews: { byteOffset?: number; byteStride?: number }[];
  };
  const bin = buf.subarray(20 + jsonLen + 8);
  const local = (n: Node): number[] => {
    if (n.matrix) return n.matrix;
    const [tx, ty, tz] = n.translation ?? [0, 0, 0];
    const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
    const [sx, sy, sz] = n.scale ?? [1, 1, 1];
    return [
      (1 - 2 * (y * y + z * z)) * sx!, 2 * (x * y + w * z) * sx!, 2 * (x * z - w * y) * sx!, 0,
      2 * (x * y - w * z) * sy!, (1 - 2 * (x * x + z * z)) * sy!, 2 * (y * z + w * x) * sy!, 0,
      2 * (x * z + w * y) * sz!, 2 * (y * z - w * x) * sz!, (1 - 2 * (x * x + y * y)) * sz!, 0,
      tx!, ty!, tz!, 1,
    ];
  };
  const mul = (a: number[], b: number[]) => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + (i % 4)]! * b[Math.floor(i / 4) * 4 + k]!, 0));
  const out = new Map<number, number>();
  gltf.scenes.forEach((scene, index) => {
    let r = 0;
    let top = 0;
    const visit = (ni: number, parent: number[]) => {
      const n = gltf.nodes[ni]!;
      const m = mul(parent, local(n));
      for (const prim of n.mesh === undefined ? [] : gltf.meshes[n.mesh]!.primitives) {
        const acc = gltf.accessors[prim.attributes.POSITION]!;
        const bv = gltf.bufferViews[acc.bufferView]!;
        const off = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
        for (let i = 0; i < acc.count; i++) {
          const [x, y, z] = [0, 1, 2].map((k) => bin.readFloatLE(off + i * (bv.byteStride ?? 12) + k * 4)) as [number, number, number];
          const wy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
          top = Math.max(top, wy);
          if (wy > 0.03) r = Math.max(r, Math.hypot(m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!));
        }
      }
      for (const c of n.children ?? []) visit(c, m);
    };
    for (const ni of scene.nodes) visit(ni, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    out.set(index, r);
    MEASURED_HEIGHT.set(index, top);
  });
  return out;
}
const MEASURED_HEIGHT = new Map<number, number>();
const MEASURED = measureFootprints();
const dist = (a: readonly [number, number], b: readonly [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const pose = (route: CitizenRoute, st: MotionState, t: number, reduced = false) => ({ ...citizenPose(route, st, t, reduced) });
const fromDoor = (route: CitizenRoute, p: { x: number; z: number }) => dist([p.x, p.z], route.door);

describe("house footprints", () => {
  it("match the kit: every table radius covers the measured model and is at most 0.02 larger", () => {
    for (const [model, r] of Object.entries(MODEL_FOOTPRINT)) {
      const measured = MEASURED.get(Number(model))!;
      expect(measured).toBeGreaterThan(0.3);
      expect(r).toBeGreaterThanOrEqual(measured);
      expect(r - measured).toBeLessThanOrEqual(0.02);
      const h = MODEL_HEIGHT[Number(model)]!;
      expect(h).toBeGreaterThanOrEqual(MEASURED_HEIGHT.get(Number(model))!);
      expect(h - MEASURED_HEIGHT.get(Number(model))!).toBeLessThanOrEqual(0.02);
    }
    for (const m of [KIT.CASTLE, KIT.SCAFFOLDING, KIT.HALF_BUILT_A, KIT.HALF_BUILT_B, KIT.DESTROYED, ...Object.values(LANDMARK_MODELS)]) expect(MODEL_FOOTPRINT[m]).toBeDefined();
  });

  it("use the same model per house as Houses and HouseStates draw", () => {
    const view = withStates(landmarkVillage(60));
    const models = houseModels(view.citizens);
    const drawn = new Map<string, number>();
    for (const [model, items] of buildHouseGroups(view)) for (const p of items) drawn.set(p.path, model);
    for (const c of view.citizens) expect(models.get(c.path)).toBe(modelForHouseState(c.houseState, c.seed) ?? drawn.get(c.path));
  });
});

describe("citizen routes", () => {
  const cases = [
    ["24 files", small],
    ["180 files", big],
    ["24 files with landmarks and house states", withStates(landmarkVillage(24))],
    ["180 files with landmarks and house states", withStates(landmarkVillage(180))],
  ] as const;
  for (const [name, view] of cases) {
    it(`stay on the own ring and district lanes, and no pose ever enters a house footprint (${name})`, () => {
      const net = walkNetwork(view);
      const models = houseModels(view.citizens);
      // Measured footprint (not the table) plus the walker's body: the real walls.
      const walls = [
        { at: tileWorld(CASTLE_TILE), r: MEASURED.get(KIT.CASTLE)! + WALKER_RADIUS },
        ...view.citizens.map((c) => ({ at: tileWorld(c.tile), r: MEASURED.get(models.get(c.path)!)! + WALKER_RADIUS })),
      ];
      const keepByTile = new Map(net.obstacles.map((o) => [o.tile, o.keep]));
      const tileByPath = new Map(view.citizens.map((c) => [c.path, c.tile]));
      const paths = deriveVillagePaths(
        view.districts.map((d) => ({ id: d.id, seedAnchor: d.seedAnchor, citizenTiles: d.citizenPaths.map((p) => tileByPath.get(p)!) })),
      );
      const linesByDistrict = new Map<string, ReturnType<typeof pathPolyline>[]>();
      for (const p of paths) linesByDistrict.set(p.districtId, [...(linesByDistrict.get(p.districtId) ?? []), pathPolyline(p)]);
      // Violations are collected in plain loops and checked once: one expect per point is what made this slow.
      const bad: string[] = [];
      let lanePoints = 0;
      let walkers = 0;
      for (const c of view.citizens) {
        const route = net.routes.get(c.path)!;
        const keep = keepByTile.get(`${c.tile.q},${c.tile.r}`)!;
        const lines = linesByDistrict.get(c.districtId) ?? [];
        if (route.out.some((l) => l.length > 0.3)) walkers++;
        const points = route.out.map((line) => linePoints(line));
        // Exact pruning: a wall farther from the centre than every route point plus its radius cannot be hit.
        const reach = Math.max(0, ...points.flat().map((p) => dist(p, route.centre)));
        const reachable = walls.filter((w) => dist(w.at, route.centre) < reach + w.r);
        points.forEach((pts, li) =>
          pts.forEach((p, i) => {
            for (const w of reachable) if (dist(p, w.at) < w.r) bad.push(`${c.path} line ${li} point ${i} inside wall at ${w.at}`);
            if (i === 0) {
              if (dist(p, route.door) >= 1e-9) bad.push(`${c.path} line ${li} does not start at the door`);
              return;
            }
            const r = dist(p, route.centre);
            const onRing = r >= keep - 1e-9 && r <= keep + 0.03;
            const onLane = lines.some((l) => l.some((q, k) => k > 0 && segDist(p, l[k - 1]!, q) < 1e-6));
            if (onLane && !onRing) lanePoints++;
            if (!onRing && !onLane) bad.push(`${c.path} line ${li} point ${i} off ring and lanes`);
          }),
        );
        // Moving poses (chords between points included) over a long window never enter a house either.
        const nearby = walls.filter((w) => dist(w.at, route.centre) < 4);
        for (let t = 0; t < 60000; t += 200) {
          const p = pose(route, INITIAL_MOTION, t);
          for (const w of nearby) if (dist([p.x, p.z], w.at) < w.r) bad.push(`${c.path} pose at ${t} ms inside wall at ${w.at}`);
        }
      }
      expect(bad).toEqual([]);
      expect(lanePoints).toBeGreaterThan(0);
      expect(walkers).toBeGreaterThan(view.citizens.length * 0.6);
    }, 120000);
  }

  it("doors sit at the exact front angle, the nearest clear ring angle, or a stepped-out spot", () => {
    const view = withStates(landmarkVillage(180));
    const net = walkNetwork(view);
    const blocked = (p: [number, number]) => net.obstacles.some((o) => dist(p, [o.x, o.z]) < o.keep - 1e-9);
    const at = (route: CitizenRoute, radius: number, angle: number): [number, number] => [
      route.centre[0] + Math.cos(angle) * radius,
      route.centre[1] + Math.sin(angle) * radius,
    ];
    let frontClear = 0;
    let ringClear = 0;
    let steppedOut = 0;
    for (const c of view.citizens) {
      const route = net.routes.get(c.path)!;
      const front = at(route, route.ring, DOOR_ANGLE);
      expect(blocked(route.door), `${c.path} door is inside a footprint`).toBe(false);
      if (!blocked(front)) {
        frontClear++;
        expect(route.doorAngle).toBeCloseTo(DOOR_ANGLE, 9);
        expect(dist(route.door, front)).toBeLessThan(1e-9);
      } else {
        const step = Math.PI / 24;
        let nearer: [number, number] | null = null;
        for (let k = 1; k <= 24 && !nearer; k++)
          for (const sign of [1, -1]) {
            const angle = DOOR_ANGLE + sign * k * step;
            const spot = at(route, route.ring, angle);
            if (!blocked(spot)) {
              nearer = spot;
              break;
            }
          }
        if (nearer) {
          ringClear++;
          expect(dist(route.door, nearer), `${c.path} is not at the nearest clear ring angle`).toBeLessThan(1e-6);
        } else {
          steppedOut++;
          expect(dist(route.door, route.centre)).toBeGreaterThan(route.ring + 1e-9);
        }
      }
    }
    // Measured on landmarkVillage(180): front clear, nearest clear ring angle, stepped outward.
    expect(frontClear).toBe(120);
    expect(ringClear).toBe(53);
    expect(steppedOut).toBe(7);
    expect(frontClear + ringClear + steppedOut).toBe(view.citizens.length);
  });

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
      // One body is the whole villager, as wide as it is tall.
      expect(l.bodyY + l.bodyHalfHeight).toBeCloseTo(h, 9);
      expect(2 * l.bodyRadius).toBeCloseTo(h, 9);
      expect(l.bodyRadius).toBeLessThanOrEqual(WALKER_RADIUS + 1e-12);
      // The face marks (cheeks reach 0.47 face sizes either side of centre) fit within the body width.
      expect(0.47 * l.faceSize).toBeLessThan(l.bodyRadius);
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
