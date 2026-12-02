// Draw-call budget of a frame (task 23.20). Pure: it lists the draw groups the scene builds for a view, from
// the same group builders the components use (house, house-state, decor, scenery and detail groups, the cursed
// scene descriptors), so it cannot drift from the scene. `partsOf(model)` is the number of kit parts of a model
// (one InstancedMesh per part). The post passes are counted per tier from the measured composer chain.
import { SCENERY_MODELS } from "@core/scenery";
import { buildCursedSceneDescriptors } from "@core/cursed-scene";
import type { VillageViewModel } from "@core/view";
import { buildHouseGroups, castlePlacement } from "./Houses";
import { buildHouseStateGroups } from "./HouseStates";
import { buildDecorGroups, DECOR_MODELS } from "./FreedDecor";
import { buildGlows } from "./DistrictGlow";
import { deriveViewScenery, sceneryByModel } from "./Scenery";
import { deriveViewDetails, detailGroups } from "./WorldDetails";
import { graveSpots } from "./death";
import { CLOUD_MODELS, CLOUD_SLOTS } from "./Sky";
import { MAX_BOLTS } from "./strikes";
import { ambientEffects, particleBudget } from "./lifeMath";
import { islandRadiusOf } from "./camera";
import { creaturesShown } from "./creatures";
import { effectiveFlags, type DegradeLevel, type QualityTier } from "../state/quality";

export interface DrawGroup {
  name: string;
  /** Main-pass draw calls of the group. */
  calls: number;
  /** Casts into the shadow map (drawn again in the sun's shadow pass). */
  shadow: boolean;
  /** Writes depth (opaque), so the SSAO normal pass draws it too. Transparent effects do not. */
  normal: boolean;
}

/** Fullscreen draw calls per composer stage, from `renderer.info` on the measured chain (22 on High: faces 2, SSAO 3, bloom 11, tilt-shift 3, outline/vignette/grain 3). */
export const POST_CALLS = { faces: 2, ssao: 3, bloom: 11, tiltShift: 3, effects: 3 } as const;

const g = (name: string, calls: number, shadow: boolean, normal: boolean): DrawGroup => ({ name, calls, shadow, normal });

/** The draw groups of a view. */
export function drawGroups(view: VillageViewModel, partsOf: (model: number) => number, tier: QualityTier = "high", degrade: DegradeLevel = 0): DrawGroup[] {
  const parts = (m: number) => Math.max(1, partsOf(m));
  const out: DrawGroup[] = [];
  const night = view.ambience === "night";
  out.push(g("ground", 1, false, true), g("castle-square", 1, false, true), g("village-paths", 1, false, true));
  // Details: cozy draws every group (fences, well, gate); cursed only the fence runs.
  const details = deriveViewDetails(view);
  const fenceModels = new Set(details.borders.filter((b) => b.kind === "fence").map((b) => b.model));
  let detailCalls = 0;
  for (const model of detailGroups(details).keys()) if (!night || fenceModels.has(model)) detailCalls += parts(model);
  out.push(g(night ? "world-details-night" : "world-details", detailCalls, true, true));
  // Houses, house states, the castle.
  let houses = parts(castlePlacement().model);
  for (const model of buildHouseGroups(view).keys()) houses += parts(model);
  out.push(g("houses", houses, true, true));
  let states = 0;
  for (const model of buildHouseStateGroups(view).keys()) states += parts(model);
  out.push(g("house-states", states, true, true));
  let decor = 0;
  for (const decorKind of buildDecorGroups(view).keys()) decor += parts(DECOR_MODELS[decorKind]);
  out.push(g("freed-decor", decor, true, true));
  // The graveyard (task 23.26): all stones (headstones and secret graves) are one instanced mesh, the candles (wax and flame) another, the
  // red glow under the graves a third; the ghosts (the faint seated ones and those of a death or a revival) are one mesh. A house that
  // is sinking or rising stays in the instanced mesh of its model, so it costs no draw. The candles and the glow are transparent with no
  // depth write: no shadow, and the SSAO normal pass skips them.
  const tombs = view.tombstones.length;
  const secret = graveSpots(view).length;
  out.push(g("gravestones", tombs + secret > 0 ? 1 : 0, true, true), g("candles", tombs > 0 ? 1 : 0, false, false), g("grave-glow", secret > 0 ? 1 : 0, false, false));
  // Task 23.27: the pale ghosts that rise from a grave use the same pool, so any stone (headstone or secret grave) makes the draw. The thin mist over the
  // graves is a few more puffs of the ground fog (no draw of its own).
  out.push(g("ghosts", tombs + secret > 0 ? 1 : 0, false, false));
  // Scenery, water, shoreline, horizon.
  let scenery = 0;
  for (const model of sceneryByModel(deriveViewScenery(view), view).keys()) scenery += parts(model);
  out.push(g("scenery", scenery, true, true));
  out.push(g("water", 1 + parts(SCENERY_MODELS.water), false, true), g("shoreline", 1, false, true));
  // Citizens: bodies, shadow blobs and all faces are one draw each (the faces are drawn by the face pass).
  out.push(g("citizen-bodies", view.citizens.length > 0 ? 1 : 0, true, true), g("citizen-shadow-blobs", view.citizens.length > 0 ? 1 : 0, false, false));
  // The ink outline (task 23.23): one more instanced draw on every tier, on the bodies' matrices. It writes no depth and
  // casts no shadow, so the shadow and normal passes never draw it; the low tier's generic hulls skip bodies and it.
  out.push(g("citizen-outline", view.citizens.length > 0 ? 1 : 0, false, false));
  const faces = view.citizens.length > 0 ? 1 : 0;
  out.push(g("citizen-faces", faces, false, false));
  // Sky: clouds (one group per cloud per part), cozy cloud shadows (one draw), the moon at night, the bolt pool.
  let clouds = 0;
  for (const slot of CLOUD_SLOTS) clouds += parts(CLOUD_MODELS[slot.model]!);
  out.push(g("clouds", clouds, false, false));
  if (!night) out.push(g("cloud-shadow", 1, false, false));
  // The moon is an opaque sphere (in the normal pass) and a transparent halo sprite (skipped there).
  if (night) out.push(g("moon", 1, false, true), g("moon-halo", 1, false, false), g("lightning-bolt", MAX_BOLTS, false, false));
  // Life: smoke and the flag in both views; the cursed-only kinds in the cursed view.
  const budget = particleBudget(tier, false, degrade >= 3 ? 0.5 : 1);
  const on = ambientEffects(view.ambience);
  out.push(g("castle-flag", 1, true, true));
  if (on.smoke && budget.smoke > 0) out.push(g("chimney-smoke", 1, false, false));
  if (on.wisps && budget.wisps > 0) out.push(g("ghost-wisps", 1, false, false));
  if (on.fireflies && budget.fireflies > 0) out.push(g("fireflies", 1, false, false));
  if (on.crows && budget.crows > 0) out.push(g("fence-crows", 1, false, true));
  if (night) {
    const scene = buildCursedSceneDescriptors(view, islandRadiusOf(view));
    const kinds = new Set(scene.groundPatches.map((p) => p.kind));
    out.push(g("ground-patches", kinds.size, false, true));
    let props = 0;
    for (const model of new Set(scene.props.map((p) => p.model))) props += parts(model);
    out.push(g("problem-graveyards", props, true, true));
    out.push(g("ground-mist", scene.mist.length > 0 ? 1 : 0, false, false));
    out.push(g("cursed-windows", scene.windows.length > 0 ? 1 : 0, false, false));
    out.push(g("window-embers", scene.windows.some((w) => w.state === "sick") ? 1 : 0, false, false));
    // Task 23.27: the glowing eyes in the dark windows of sick houses are one instanced quad mesh (additive, no depth write: no shadow, not in the normal pass).
    out.push(g("window-eyes", scene.windows.some((w) => w.state === "sick") ? 1 : 0, false, false));
    out.push(g("ground-fog", 1, false, false));
    if (budget.rain > 0) out.push(g("rain-streaks", 1, false, false));
    if (budget.splashes > 0) out.push(g("rain-splashes", 1, false, false));
    if (view.bats && budget.bats > 0) out.push(g("bats", 1, false, false));
    // Task 27: the spiders on Sick houses are one instanced mesh with a transparent, no-depth-write material: no shadow, and the SSAO normal pass
    // and the low tier's hull skip it (PostFx.skipsNormalPass), so it is one draw. The bats over Sick houses share the bats mesh above: no draw of their own.
    if (creaturesShown(view) && view.citizens.some((c) => c.face === "sick")) out.push(g("house-spiders", 1, false, false));
    out.push(g("castle-crows", 1, false, false));
    if (view.castle.whiteEyes) out.push(g("castle-eyes", 2, false, true));
    if (view.chronicler) out.push(g("chronicler-orb", 4, false, true));
    // The one beam mesh (task 23.24): additive, transparent, no depth write, no shadow, so neither the shadow nor the normal pass draws it.
    if (view.chronicler && tier !== "low" && tier !== "off") out.push(g("chronicler-beam", 1, false, false));
    if (buildGlows(view).some((x) => x.kind === "freed")) out.push(g("district-glow-discs", 1, false, false));
  } else if (buildGlows(view).some((x) => x.kind === "freed")) out.push(g("district-glow-discs", 1, false, false));
  return out.filter((x) => x.calls > 0);
}

export interface DrawBudget {
  groups: DrawGroup[];
  main: number;
  shadow: number;
  /** SSAO normal pass: the opaque groups again. */
  normal: number;
  /** Outline hulls of the low tier: a back-face copy of every instanced group (the citizens have their own outline). */
  hulls: number;
  post: number;
  total: number;
}

/** Expected draw calls of a whole frame (main, shadow map, normal pass, hulls, post passes), worst case (every effect showing). */
export function drawCallBudget(view: VillageViewModel, tier: QualityTier, partsOf: (model: number) => number, degrade: DegradeLevel = 0): DrawBudget {
  const groups = drawGroups(view, partsOf, tier, degrade);
  const flags = effectiveFlags(tier, degrade);
  const sum = (f: (x: DrawGroup) => boolean) => groups.filter(f).reduce((n, x) => n + x.calls, 0);
  // The faces are drawn by the composer's face pass, not the main render: they are counted under post there.
  const composer = flags.outline === "post";
  const main = sum((x) => !(composer && x.name === "citizen-faces"));
  const shadow = sum((x) => x.shadow);
  const normal = flags.ssao ? sum((x) => x.normal) : 0;
  const hulls = flags.outline === "hull" ? sum((x) => x.normal && x.name !== "citizen-faces" && x.name !== "citizen-bodies" && x.name !== "house-spiders") : 0;
  const post = composer
    ? POST_CALLS.faces + POST_CALLS.effects + (flags.ssao ? POST_CALLS.ssao : 0) + (flags.bloom ? POST_CALLS.bloom : 0) + (flags.tiltShift ? POST_CALLS.tiltShift : 0)
    : 0;
  return { groups, main, shadow, normal, hulls, post, total: main + shadow + normal + hulls + post };
}
