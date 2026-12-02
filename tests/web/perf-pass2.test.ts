// Task 23.22 (performance pass 2): allocation per frame, cached routes, the world feed, render classes, the warm-up stand-ins.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { deriveWorldState } from "@core/world";
import { cozyView, cursedView, type VillageViewModel } from "@core/view";
import type { Snapshot, WorldState } from "@core/types";
import {
  INITIAL_MOTION,
  cachedCitizenPose,
  citizenPose,
  createCrowd,
  createPoseCache,
  newPose,
  stepCrowd,
  wallGrid,
  walkNetwork,
  walkNetworkCached,
  walkNetworkKey,
  WALKER_RADIUS,
} from "../../src/web/scene/walking";
import { faceMatrix } from "../../src/web/scene/faceLayout";
import { keepCameraClear } from "../../src/web/scene/camera";
import { hyp } from "../../src/web/scene/hyp";
import { RENDER_CLASS_COUNT, renderClassOf } from "../../src/web/scene/renderClasses";
import { createWorldFeed, shareStructure } from "../../src/web/state/worldFeed";
import { WARMUP_AFTER_FRAMES, WARMUP_TIMEOUT_MS, standInsFor, type WarmNode } from "../../src/web/scene/warmupPlan";
import { newAdaptiveState, stepAdaptive } from "../../src/web/state/quality";
import { allocatedBytes } from "./alloc-meter";

function snapshot(files: number, folders = 10): Snapshot {
  return {
    projectName: "p",
    files: Array.from({ length: files }, (_, i) => ({ path: `src/f${i % folders}/file${i}.ts` })),
    omittedFileCount: 0,
    importEdges: [],
    tasks: [],
    testFailures: [],
    secretFindings: [],
  };
}
const worldOf = (files: number): WorldState => deriveWorldState(snapshot(files), null, { nowMs: 0 }).world;
const viewOf = (files: number): VillageViewModel => cursedView(worldOf(files), "p");

describe("no allocation in the per-frame helpers", () => {
  it("one frame of 250 walking citizens (crowd step, poses, remembered poses) stays well under the old figure", async () => {
    const view = viewOf(250);
    const net = walkNetwork(view);
    const entries = view.citizens.map((c) => ({ route: net.routes.get(c.path)!, state: INITIAL_MOTION }));
    const crowd = createCrowd(view.citizens.map((c) => c.seed), 0);
    const walls = wallGrid(net.obstacles);
    const cache = createPoseCache(entries.length);
    const poseAt = (i: number, t: number, out: ReturnType<typeof newPose>) => cachedCitizenPose(cache, i, entries[i]!.route, entries[i]!.state, t, out);
    const pose = newPose();
    const frame = () => {
      stepCrowd(crowd, 16.7, WALKER_RADIUS, walls, poseAt);
      for (let i = 0; i < entries.length; i++) cachedCitizenPose(cache, i, entries[i]!.route, entries[i]!.state, crowd.clock[i]!, pose);
    };
    for (let f = 0; f < 120; f++) frame();
    const frames = 60;
    const bytes = await allocatedBytes(() => {
      for (let f = 0; f < frames; f++) frame();
    }, 2048);
    // Before this pass: about 226 KB per frame (arrays built per citizen per frame, Math.hypot, closures). Now about 110 KB.
    expect(bytes / frames).toBeLessThan(170_000);
  }, 60_000);

  /**
   * Bytes per call of `fn` once it has been warmed up (cold code boxes numbers in the interpreter). Measured in three
   * windows, returning the smallest: a window that catches V8 before optimized code is installed only adds bytes,
   * so the smallest of three windows is the steady state.
   */
  async function perCall(fn: (i: number) => void, calls = 3000): Promise<number> {
    for (let i = 0; i < 30_000; i++) fn(i);
    let best = Infinity;
    for (let w = 0; w < 3; w++) {
      const bytes = await allocatedBytes(() => {
        for (let i = 0; i < calls; i++) fn(i);
      }, 512);
      best = Math.min(best, bytes / calls);
    }
    return best;
  }
  it("faceMatrix, hyp and the adaptive controller allocate (almost) nothing per call", async () => {
    const body = { x: 1, y: 0.5, z: 2, radius: 0.2, halfHeight: 0.25, heading: 0.7, roll: 0.05 };
    const cam = { x: 0, y: 30, z: 27 };
    const spot = { x: 0, y: 0, z: 0, tilt: 0, surface: 0 };
    const m = new Float32Array(16);
    let sink = 0;
    // Numbers passed or stored in a closure variable may be boxed (16 bytes each); nothing else may be built.
    expect(await perCall((i) => { body.heading = i * 0.01; faceMatrix(body, cam, 0.1, spot, m); sink += m[0]!; })).toBeLessThan(200);
    expect(await perCall((i) => { sink += hyp(i, 3, 4); })).toBeLessThan(200);
    const state = newAdaptiveState(0);
    // A clock that keeps moving forward across the warm-up and the measured calls, so both take the same path.
    let clock = 0;
    expect(await perCall(() => { clock += 500; stepAdaptive(state, 40, clock); })).toBeLessThan(200);
    expect(sink).not.toBeNaN();
  }, 60_000);
  it("the camera guard allocates only its small result per call, however many houses there are", async () => {
    const obstacles = Array.from({ length: 250 }, (_, i) => ({ x: i * 0.1, z: -i * 0.1, r: 0.4, h: 0.5 }));
    let sink = 0;
    // One result array of three numbers (about 40 bytes); the 250 distance checks used to allocate one number each.
    expect(await perCall((i) => { sink += keepCameraClear([i % 7, 1, 2], obstacles)[1]; }, 1000)).toBeLessThan(400);
    expect(sink).not.toBeNaN();
  }, 60_000);
  it("the hot files do not call Math.hypot (it allocates in V8) and faceMatrix creates no closure", () => {
    const root = join(__dirname, "..", "..", "src", "web", "scene");
    for (const f of ["walking.ts", "faceLayout.ts", "AmbientLife.tsx", "CastleCrows.tsx", "Bats.tsx", "Rain.tsx", "camera.ts"]) {
      expect(readFileSync(join(root, f), "utf8"), f).not.toMatch(/Math\.hypot\(/);
    }
    const face = readFileSync(join(root, "faceLayout.ts"), "utf8");
    const body = face.slice(face.indexOf("export function faceMatrix"), face.indexOf("export function facePatchWorldPoint"));
    expect(body).not.toMatch(/=>|function\s*\(|const put\b/);
  });
});

describe("remembered poses", () => {
  it("give exactly what citizenPose gives, for the same and for new times", () => {
    const view = viewOf(40);
    const net = walkNetwork(view);
    const cache = createPoseCache(view.citizens.length);
    const a = newPose();
    const b = newPose();
    view.citizens.forEach((c, i) => {
      const route = net.routes.get(c.path)!;
      for (const t of [0, 1234, 1234, 5000.5, 1234, 99_999]) {
        cachedCitizenPose(cache, i, route, INITIAL_MOTION, t, a);
        citizenPose(route, INITIAL_MOTION, t, false, b);
        expect(a).toEqual(b);
      }
    });
  });
});

describe("cached routes", () => {
  it("are the same as a full computation, and the same object while the layout key is unchanged", () => {
    const view = viewOf(60);
    const full = walkNetwork(view);
    const cached = walkNetworkCached(view);
    expect([...cached.routes.keys()]).toEqual([...full.routes.keys()]);
    for (const [path, route] of full.routes) expect(cached.routes.get(path)).toEqual(route);
    expect(cached.obstacles).toEqual(full.obstacles);
    expect(walkNetworkCached(view)).toBe(cached);
    // A new view object from a new message with the same layout (even with other faces) reuses it.
    const again = cursedView(worldOf(60), "p");
    expect(again).not.toBe(view);
    expect(walkNetworkCached(again)).toBe(cached);
    const calmer = { ...again, citizens: again.citizens.map((c) => ({ ...c, face: "happy" as const, expression: "happy" as const, redTint: false })) };
    expect(walkNetworkKey(calmer)).toBe(walkNetworkKey(view));
    expect(walkNetworkCached(calmer)).toBe(cached);
  });
  it("change when a citizen moves, a house changes state or a file appears", () => {
    const view = viewOf(30);
    const key = walkNetworkKey(view);
    const moved = { ...view, citizens: view.citizens.map((c, i) => (i === 0 ? { ...c, tile: { q: c.tile.q + 1, r: c.tile.r } } : c)) };
    expect(walkNetworkKey(moved)).not.toBe(key);
    const burnt = { ...view, citizens: view.citizens.map((c, i) => (i === 1 ? { ...c, houseState: c.houseState === "normal" ? ("broken" as const) : ("normal" as const) } : c)) };
    expect(walkNetworkKey(burnt)).not.toBe(key);
    expect(walkNetworkKey(viewOf(31))).not.toBe(key);
  });
});

describe("the world feed", () => {
  const raw = (files: number, extra: Partial<WorldState> = {}, canFinish = false) => JSON.stringify({ projectName: "p", world: { ...worldOf(files), ...extra }, canFinish });
  it("returns the first message, skips the same text again, and skips a rewrite that changes nothing", () => {
    const feed = createWorldFeed();
    const first = raw(50);
    const s1 = feed.accept(first);
    expect(s1).not.toBeNull();
    expect(s1!.views.cursed.citizens).toHaveLength(50);
    expect(feed.accept(first)).toBeNull();
    // Same data, different text (key order): parsed, but nothing the page shows changed.
    const w = JSON.parse(first) as { projectName: string; world: WorldState; canFinish: boolean };
    const reordered = JSON.stringify({ canFinish: w.canFinish, world: w.world, projectName: w.projectName });
    expect(reordered).not.toBe(first);
    expect(feed.accept(reordered)).toBeNull();
    expect(feed.accept("not json")).toBeNull();
  });
  it("keeps the identity of every part that did not change", () => {
    const feed = createWorldFeed();
    const s1 = feed.accept(raw(50))!;
    const s2 = feed.accept(raw(50, { phase: "cursed", jinxSeq: 3 }))!;
    expect(s2).not.toBeNull();
    expect(s2.phase).toBe("cursed");
    // The cozy view does not depend on the phase: the very same objects.
    expect(s2.views.cozy.citizens).toBe(s1.views.cozy.citizens);
    expect(s2.views.cozy.districts).toBe(s1.views.cozy.districts);
    const w = worldOf(50);
    const changed = { ...w, citizens: w.citizens.map((c, i) => (i === 0 ? { ...c, path: c.path + "x" } : c)) };
    const s3 = feed.accept(JSON.stringify({ projectName: "p", world: changed, canFinish: false }))!;
    expect(s3.views.cozy.citizens).not.toBe(s2.views.cozy.citizens);
    expect(s3.views.cozy.citizens[1]).toBe(s2.views.cozy.citizens[1]);
  });
  it("reports a changed canFinish, project name or finished flag", () => {
    const feed = createWorldFeed();
    expect(feed.accept(raw(5))).not.toBeNull();
    expect(feed.accept(raw(5, {}, true))!.canFinish).toBe(true);
    expect(feed.accept(raw(5, { finished: true }, true))!.finished).toBe(true);
  });
  it("shareStructure returns the old value whole when equal, and shares unchanged elements", () => {
    const a = { list: [{ n: 1 }, { n: 2 }], flag: true, nested: { x: [1, 2, 3] } };
    expect(shareStructure(a, JSON.parse(JSON.stringify(a)))).toBe(a);
    const b = JSON.parse(JSON.stringify(a)) as typeof a;
    b.list[1]!.n = 5;
    const out = shareStructure(a, b);
    expect(out).not.toBe(a);
    expect(out.list[0]).toBe(a.list[0]);
    expect(out.list[1]).toEqual({ n: 5 });
    expect(out.nested).toBe(a.nested);
  });
});

describe("render classes", () => {
  it("separate plain meshes, instanced meshes and instanced meshes with colours", () => {
    expect(RENDER_CLASS_COUNT).toBe(3);
    expect(renderClassOf({})).toBe(0);
    expect(renderClassOf({ isInstancedMesh: true, instanceColor: null })).toBe(1);
    expect(renderClassOf({ isInstancedMesh: true, instanceColor: {} })).toBe(2);
    expect(renderClassOf({ isInstancedMesh: false, instanceColor: {} })).toBe(0);
  });
});

describe("pointer events", () => {
  it("only the citizens and the headstones and secret graves (task 23.26) declare pointer handlers, so the raycaster never tests fog, rain, scenery, clouds or paths", () => {
    const root = join(__dirname, "..", "..", "src", "web", "scene");
    const withHandlers = readdirSync(root).filter((f) => /\.tsx$/.test(f) && /\bonPointer\w*=|\bonClick=|\bonDoubleClick=|\bonWheel=/.test(readFileSync(join(root, f), "utf8")) && !/<button/.test(readFileSync(join(root, f), "utf8")));
    expect(withHandlers).toEqual(["Citizen.tsx", "Graveyard.tsx"]);
  });
});

describe("warm-up stand-ins", () => {
  const node = (name: string, extra: Partial<WarmNode> = {}): WarmNode => ({ name, visible: false, children: [], ...extra });
  it("one stand-in per distinct material and kind, with the colour variant of instanced meshes kept apart", () => {
    const bolt = { id: "bolt" };
    const rain = { id: "rain" };
    const rings = { id: "rings" };
    const wisp = { id: "wisp" };
    const hidden = [
      node("bolt-0", { isMesh: true, material: bolt }),
      node("bolt-1", { isMesh: true, material: bolt }),
      node("rain-streaks", { isMesh: true, isInstancedMesh: true, material: rain }),
      node("rain-splashes", { isMesh: true, isInstancedMesh: true, material: rings, instanceColor: {} }),
      node("rain-splashes-2", { isMesh: true, isInstancedMesh: true, material: rings, instanceColor: {} }),
      node("rain-splashes-plain", { isMesh: true, isInstancedMesh: true, material: rings, instanceColor: null }),
      node("wisps", { isPoints: true, material: wisp }),
      node("lamp", { isLight: true }),
      node("empty-group"),
    ];
    const plan = standInsFor(hidden);
    expect(plan.map((p) => `${p.kind}:${(p.material as { id: string }).id}:${p.colored}`)).toEqual([
      "mesh:bolt:false",
      "instanced:rain:false",
      "instanced:rings:true",
      "instanced:rings:false",
      "points:wisp:false",
    ]);
    expect(standInsFor([])).toEqual([]);
  });
  it("a material list gives one stand-in per material", () => {
    const a = { id: "a" };
    const b = { id: "b" };
    expect(standInsFor([node("two", { isMesh: true, material: [a, b] })]).map((p) => p.material)).toEqual([a, b]);
  });
  it("the compile is followed by enough frames to draw the stand-ins and warm the per-frame code, within the overlay limit", () => {
    expect(WARMUP_AFTER_FRAMES).toBeGreaterThanOrEqual(6);
    expect(WARMUP_TIMEOUT_MS).toBeLessThanOrEqual(5000);
  });
});

describe("the cozy view is unaffected by the feed's sharing", () => {
  it("cozyView still never shows the real state", () => {
    const view = cozyView(worldOf(20), "p");
    expect(view.citizens.every((c) => c.face === "happy" && !c.redTint)).toBe(true);
  });
});
