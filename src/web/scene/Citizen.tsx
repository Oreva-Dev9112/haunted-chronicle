import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Html } from "@react-three/drei";
import { CitizenCard } from "../ui/CitizenCard";
import { captionFor, speakOnClick, usePlayingVoice } from "../state/voice";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import * as THREE from "three";
import type { CitizenView, DistrictView, Expression, VillageViewModel } from "@core/view";
import { FACE_SIZE } from "./sceneMath";
import { EYE_MARKS, FACE_LAYOUT, faceCap, faceMatrix, facePatchGrid } from "./faceLayout";
import { ATLAS_CELL_UV, FACE_ATLAS_PX, FACE_CELLS, FACE_CELL_PX, cellPixelOrigin, cellUvOffset, closedCell, expressionCell, type FaceCell } from "./faceAtlas";
import { NO_STRIKE_AGE, blinkMood, blinkParams, newBlinkParams } from "./blink";
import {
  FLINCH_HOP,
  FLINCH_MS,
  FLINCH_STAGGER_MS,
  INK_COLOR,
  LOOK_UP_SHIFT,
  OUTLINE_MAX_SHARE,
  OUTLINE_PX,
  citizenExpression,
  flinchAt,
  flinchStaggerMs,
  glanceUpWeight,
  holdBegin,
  holdEnd,
  latestStrikeAge,
  newFlinch,
  newStareHold,
  rimPulse,
  trembleAt,
  type Tremble,
} from "./cartoon";
import { clampFrameDelta, pageNow } from "../state/visibility";
import { glowEnvelope } from "@core/glow";
import { getGlowStart, getGlowTarget } from "../state/focusGlow";
import { houseRises } from "../state/deathStore";
import { getOrbWatch, stareActive } from "../state/orbWatch";
import { stormDirector } from "../state/stormFx";
import { stormElapsedMs } from "../state/storm";
import {
  BODY_PROFILE_STEPS,
  BODY_RADIAL_SEGMENTS,
  INITIAL_MOTION,
  beanProfile,
  bodyNormal,
  newFaceSpot,
  type BodyFrame,
  citizenMood,
  citizenPose,
  cachedCitizenPose,
  createPoseCache,
  copyCrowdEntry,
  createCrowd,
  detectFreed,
  districtGathering,
  gaitShape,
  newGaitShape,
  newPose,
  nextMotionState,
  stepCrowd,
  villagerHeight,
  villagerLayout,
  walkNetworkCached,
  walkNetworkKey,
  wallClear,
  wallGrid,
  type CitizenRoute,
  type Crowd,
  type MotionState,
  type PoseAt,
} from "./walking";

/**
 * Layer that holds faces. With the composer, the camera leaves this layer out, so the main render,
 * the normal pass (SSAO) and the depth texture (ink outline) never see faces; PostFx's FacePass draws
 * them into the composer after SSAO and the ink outline. Without the composer the camera sees it.
 */
export const FACE_LAYER = 1;
/** Faces draw after the other transparent things (glow discs), so nothing is added on top of them. */
export const FACE_RENDER_ORDER = 10;
const HUE_STEPS = 24;
const INK = INK_COLOR;
let atlasTexture: THREE.CanvasTexture | undefined;
/** Face marks no longer depend on the body colour: three open and three closed-eye cells, in one atlas texture (tasks 23.20, 28.2). */
export const FACE_TEXTURE_LIMIT = 6;

export { FACE_SIZE };

/** Canvas size of a face texture; marks are placed from FACE_LAYOUT (patch space, x right, y up, -0.5..0.5). */
const FACE_TEX = FACE_CELL_PX;
const fx = (x: number): number => (0.5 + x) * FACE_TEX;
const fy = (y: number): number => (0.5 - y) * FACE_TEX;
const fl = (v: number): number => v * FACE_TEX;

function disc(g: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string): void {
  g.fillStyle = fill;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}

/** Filled oval (rx wide, ry tall) at (x, y). */
function oval(g: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, fill: string): void {
  g.fillStyle = fill;
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  g.fill();
}

/**
 * Eyes (tasks 23.23, 28.1, 28.2). Happy: two solid dark ovals, taller than wide, each with a small white catch-light up and to the
 * left. Scared: wide white eyes ringed in ink with big dark pupils and a big white highlight. Sick: droopy half-closed eyes (the lower
 * half of the oval under a slanted lid line) with a small highlight. Closed cells: happy curved lines, scared squeezed shut (chevrons
 * pointing in), sick fully closed (the slanted lid with a lash curve).
 */
function eyes(g: CanvasRenderingContext2D, cell: FaceCell): void {
  const { eyeX, eyeY, eyeRadius, eyeHalfHeight } = FACE_LAYOUT;
  const y = fy(eyeY);
  const rx = fl(eyeRadius);
  const ry = fl(eyeHalfHeight);
  g.strokeStyle = INK;
  g.lineCap = "round";
  g.lineJoin = "round";
  for (const sx of [-eyeX, eyeX]) {
    const x = fx(sx);
    const outer = sx < 0 ? -1 : 1;
    if (cell === "sick") {
      g.fillStyle = INK;
      g.beginPath();
      g.ellipse(x, y, rx, ry * 0.9, 0, 0, Math.PI);
      g.closePath();
      g.fill();
      // The lid: a thick slanted line across the top of the half eye, lower at the outer end.
      g.lineWidth = fl(0.034);
      g.beginPath();
      g.moveTo(x + outer * rx * 1.25, y + fl(0.022));
      g.lineTo(x - outer * rx * 1.25, y - fl(0.006));
      g.stroke();
      disc(g, x - rx * 0.3, y + ry * 0.4, rx * EYE_MARKS.sickHighlight, "#ffffff");
    } else if (cell === "sickClosed") {
      // Fully closed: the same slanted lid, thicker, with a small drooping lash curve under it.
      g.lineWidth = fl(0.04);
      g.beginPath();
      g.moveTo(x + outer * rx * 1.25, y + fl(0.022));
      g.lineTo(x - outer * rx * 1.25, y - fl(0.006));
      g.stroke();
      g.lineWidth = fl(0.02);
      g.beginPath();
      g.arc(x, y - fl(0.02), rx * 0.95, 0.15 * Math.PI, 0.85 * Math.PI);
      g.stroke();
    } else if (cell === "happyClosed") {
      g.lineWidth = fl(0.04);
      g.beginPath();
      g.arc(x, y + fl(0.03), rx * 0.9, 1.1 * Math.PI, 1.9 * Math.PI);
      g.stroke();
    } else if (cell === "scaredClosed") {
      // Squeezed shut: a chevron pointing toward the nose (">" on the left, "<" on the right).
      g.lineWidth = fl(0.04);
      g.beginPath();
      g.moveTo(x + outer * rx * 1.1, y - ry * 0.55);
      g.lineTo(x - outer * rx * 1.1, y);
      g.lineTo(x + outer * rx * 1.1, y + ry * 0.55);
      g.stroke();
    } else if (cell === "scared") {
      oval(g, x, y, rx * 1.2, ry * 1.12, "#ffffff");
      g.lineWidth = fl(0.02);
      g.beginPath();
      g.ellipse(x, y, rx * 1.2, ry * 1.12, 0, 0, Math.PI * 2);
      g.stroke();
      const pr = rx * EYE_MARKS.scaredPupil;
      disc(g, x, y + fl(0.005), pr, INK);
      disc(g, x - pr * 0.35, y - pr * 0.3, rx * EYE_MARKS.scaredHighlight, "#ffffff");
    } else {
      oval(g, x, y, rx, ry, INK);
      disc(g, x - rx * 0.32, y - ry * 0.36, rx * EYE_MARKS.happyHighlight, "#ffffff");
    }
  }
}

/** Mouth: a gentle small smile, a wobbly "o", a frown, or (praying) a short line. */
function mouth(g: CanvasRenderingContext2D, expression: Expression): void {
  const { mouthY, mouthWidth, mouthThickness } = FACE_LAYOUT;
  const cx = fx(0);
  const cy = fy(mouthY);
  const half = fl(mouthWidth / 2);
  g.strokeStyle = INK;
  g.fillStyle = INK;
  g.lineWidth = fl(mouthThickness);
  g.lineCap = "round";
  g.beginPath();
  if (expression === "happy") {
    // A shallow arc from 0.2 pi to 0.8 pi (its ends are 0.588 r below the arc centre, its middle r below): half the chord is 0.809 r.
    const r = half / Math.cos(0.2 * Math.PI);
    g.arc(cx, cy - 0.794 * r, r, 0.2 * Math.PI, 0.8 * Math.PI);
    g.stroke();
  } else if (expression === "scared") {
    // A small wobbly "o": a filled oval whose edge ripples.
    const rx = half * 0.46;
    const ry = half * 0.62;
    const oy = cy + fl(0.02);
    for (let k = 0; k <= 28; k++) {
      const a = (k / 28) * Math.PI * 2;
      const w = 1 + 0.1 * Math.sin(a * 5) + 0.05 * Math.sin(a * 3 + 1);
      const px = cx + Math.cos(a) * rx * w;
      const py = oy + Math.sin(a) * ry * w;
      if (k === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
    g.fill();
  } else if (expression === "sick") {
    // A frown: the arc turned over (its ends lower than its middle).
    const r = half / Math.cos(0.2 * Math.PI);
    g.arc(cx, cy + 0.794 * r, r, 1.2 * Math.PI, 1.8 * Math.PI);
    g.stroke();
  } else {
    g.moveTo(cx - half * 0.6, cy);
    g.lineTo(cx + half * 0.6, cy);
    g.stroke();
  }
}

export interface Pastel {
  /** Hue in degrees, snapped to one of 24 steps so textures can be shared. */
  hue: number;
  saturation: number;
  lightness: number;
  css: string;
}

/** Soft pastel colour for a citizen seed. Pure: the same seed always gives the same colour. */
export function pastelColor(seed: number): Pastel {
  const raw = (Math.abs(Math.trunc(seed)) * 137.508) % 360; // golden-angle spread
  const hue = (Math.round(raw / (360 / HUE_STEPS)) * (360 / HUE_STEPS)) % 360;
  const saturation = 55;
  const lightness = 75;
  return { hue, saturation, lightness, css: `hsl(${hue}, ${saturation}%, ${lightness}%)` };
}

/** Body colour: the seed's pastel about 13% darker, so the face marks on it read as one character. */
export function bodyColor(seed: number): { hue: number; saturation: number; lightness: number } {
  const p = pastelColor(seed);
  return { hue: p.hue, saturation: p.saturation, lightness: Math.round(p.lightness * 0.87 * 10) / 10 };
}

/** Draws one expression's marks (cheeks, eyes, mouth, sweat drop) into the current cell: 0..FACE_TEX on both axes. */
function drawFace(g: CanvasRenderingContext2D, cell: FaceCell): void {
  const expression: Expression = cell === "scaredClosed" ? "scared" : cell === "sickClosed" ? "sick" : cell === "happyClosed" ? "happy" : cell;
  // Cheeks: pink blush (smile), a queasy green flush when sick, none when scared (pale).
  if (expression !== "scared") {
    const cheek = expression === "sick" ? "rgba(120,170,70,0.55)" : "rgba(255,100,125,0.62)";
    disc(g, fx(-FACE_LAYOUT.cheekX), fy(FACE_LAYOUT.cheekY), fl(FACE_LAYOUT.cheekRadius), cheek);
    disc(g, fx(FACE_LAYOUT.cheekX), fy(FACE_LAYOUT.cheekY), fl(FACE_LAYOUT.cheekRadius), cheek);
  }
  eyes(g, cell);
  mouth(g, expression);
  if (expression === "scared") {
    // Sweat drop beside the right eye.
    const x = fx(FACE_LAYOUT.eyeX + FACE_LAYOUT.eyeRadius * 1.4);
    const y = fy(FACE_LAYOUT.eyeY + 0.25);
    g.fillStyle = "#6fb4e8";
    g.beginPath();
    g.moveTo(x, y - fl(0.06));
    g.quadraticCurveTo(x + fl(0.05), y, x + fl(0.036), y + fl(0.025));
    g.arc(x, y + fl(0.025), fl(0.036), 0, Math.PI, false);
    g.quadraticCurveTo(x - fl(0.05), y, x, y - fl(0.06));
    g.closePath();
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = fl(0.01);
    g.stroke();
  }
}

/** The one face atlas: a 3 x 3 grid (six cells used: three open, three closed-eye) on a transparent background, for the curved patch. */
function faceAtlas(): THREE.CanvasTexture {
  if (atlasTexture) return atlasTexture;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = FACE_ATLAS_PX;
  const g = canvas.getContext("2d");
  if (g) {
    for (const expression of FACE_CELLS) {
      const o = cellPixelOrigin(expression);
      g.save();
      g.beginPath();
      g.rect(o.x, o.y, FACE_TEX, FACE_TEX);
      g.clip();
      g.translate(o.x, o.y);
      drawFace(g, expression);
      g.restore();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.premultiplyAlpha = true;
  tex.anisotropy = 4;
  atlasTexture = tex;
  return tex;
}

let blobTexture: THREE.CanvasTexture | undefined;
/** Soft round contact shadow: a smooth dark centre fading out over the whole disc (no visible edge). */
function shadowTexture(): THREE.CanvasTexture {
  if (blobTexture) return blobTexture;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const g = canvas.getContext("2d");
  if (g) {
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 31);
    grad.addColorStop(0, "rgba(0,0,0,0.62)");
    grad.addColorStop(0.35, "rgba(0,0,0,0.46)");
    grad.addColorStop(0.65, "rgba(0,0,0,0.18)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  }
  blobTexture = new THREE.CanvasTexture(canvas);
  blobTexture.colorSpace = THREE.SRGBColorSpace;
  return blobTexture;
}

/**
 * The round body: a lathe of the circular profile (unit height and radius, standing on y = 0, a
 * sphere once scaled by bodyRadius = height / 2). Normals are the exact surface normals, straight
 * down and up at the poles, so the ends shade round with no point.
 */
export function roundBodyGeometry(): THREE.LatheGeometry {
  const g = new THREE.LatheGeometry(beanProfile(BODY_PROFILE_STEPS).map(([r, y]) => new THREE.Vector2(r, y)), BODY_RADIAL_SEGMENTS);
  const pos = g.getAttribute("position");
  const normal = g.getAttribute("normal");
  const n: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    bodyNormal(pos.getX(i), pos.getY(i), pos.getZ(i), n);
    normal.setXYZ(i, n[0], n[1], n[2]);
  }
  normal.needsUpdate = true;
  return g;
}
const BODY_GEOMETRY = roundBodyGeometry();

/** The outline hull's geometry: the same round profile at a quarter of the triangles (it only shows as a thin ring). */
const HULL_PROFILE_STEPS = 12;
const HULL_RADIAL_SEGMENTS = 20;
function hullBodyGeometry(): THREE.LatheGeometry {
  const g = new THREE.LatheGeometry(beanProfile(HULL_PROFILE_STEPS).map(([r, y]) => new THREE.Vector2(r, y)), HULL_RADIAL_SEGMENTS);
  const pos = g.getAttribute("position");
  const normal = g.getAttribute("normal");
  const n: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    bodyNormal(pos.getX(i), pos.getY(i), pos.getZ(i), n);
    normal.setXYZ(i, n[0], n[1], n[2]);
  }
  normal.needsUpdate = true;
  return g;
}
const HULL_GEOMETRY = hullBodyGeometry();

/**
 * Two-tone toon ramp for MeshToonMaterial: dotNL below about 0.05 gets TOON_SHADE, above about 0.2 gets TOON_LIT, a short
 * smooth step between (the narrow soft edge). The lit tone is below 1 because the ramp replaces dotNL, which averages lower.
 */
export const TOON_SHADE = 0.46;
export const TOON_LIT = 0.92;
let toonRamp: THREE.DataTexture | undefined;
export function toonGradient(): THREE.DataTexture {
  if (toonRamp) return toonRamp;
  const w = 64;
  const data = new Uint8Array(w);
  for (let i = 0; i < w; i++) {
    const dotNL = 2 * ((i + 0.5) / w) - 1;
    const t = Math.min(1, Math.max(0, (dotNL - 0.04) / 0.16));
    data[i] = Math.round(255 * (TOON_SHADE + (TOON_LIT - TOON_SHADE) * (t * t * (3 - 2 * t))));
  }
  const tex = new THREE.DataTexture(data, w, 1, THREE.RedFormat, THREE.UnsignedByteType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  toonRamp = tex;
  return tex;
}

/** Uniforms of the focus glow: the glowing instance index (-1 none), the envelope value 0..1 and the colour. */
interface GlowUniforms {
  index: { value: number };
  level: { value: number };
  color: { value: THREE.Color };
}
const GLOW_GOLD = new THREE.Color("#ffc65a");
const GLOW_PALE_RED = new THREE.Color("#ff8f86");

/**
 * Body toon shader (on MeshToonMaterial, which keeps the scene's lights, shadows, fog and the per-instance colour):
 * adds one small soft highlight on the upper left of the lit side (its strength follows the key light, so it is faint at
 * night) and, for Sick bodies (per-instance `bodySick`), a faint red rim that pulses with `uRim`.
 */
function bodyShader(rim: { value: number }, glow: GlowUniforms): (shader: THREE.WebGLProgramParametersWithUniforms) => void {
  return (shader) => {
    shader.uniforms.uRim = rim;
    shader.uniforms.uGlowIndex = glow.index;
    shader.uniforms.uGlowLevel = glow.level;
    shader.uniforms.uGlowColor = glow.color;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float bodySick;\nvarying float vSick;\nuniform float uGlowIndex;\nvarying float vGlow;")
      .replace("#include <color_vertex>", "#include <color_vertex>\n  vSick = bodySick;\n  vGlow = float( gl_InstanceID ) == uGlowIndex ? 1.0 : 0.0;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uRim;\nvarying float vSick;\nvarying float vGlow;\nuniform float uGlowLevel;\nuniform vec3 uGlowColor;")
      .replace(
        "#include <opaque_fragment>",
        `{
  vec3 vn = normalize( normal );
  float keyLit = clamp( dot( reflectedLight.directDiffuse, vec3( 0.3333 ) ) * 3.14159 / max( dot( diffuseColor.rgb, vec3( 0.3333 ) ), 0.01 ), 0.0, 1.0 );
  float spot = smoothstep( 0.9, 0.965, dot( vn, normalize( vec3( -0.45, 0.62, 0.64 ) ) ) );
  outgoingLight += vec3( 1.0, 0.98, 0.94 ) * spot * 0.32 * keyLit;
  float edge = pow( 1.0 - clamp( dot( vn, normalize( vViewPosition ) ), 0.0, 1.0 ), 2.2 );
  outgoingLight += vec3( 0.95, 0.1, 0.08 ) * edge * vSick * uRim * 0.5;
  // Chronicle focus glow (req 29): a soft fresnel rim plus a little flat emissive, on the focused instance only.
  float glow = vGlow * uGlowLevel;
  outgoingLight += uGlowColor * ( edge * 0.9 + 0.12 ) * glow;
}
#include <opaque_fragment>`,
      );
  };
}

/** Outline hull shader: pushes each vertex along its view-space normal by a width that covers `uOutlineK` * depth / projection[1][1] (about 4.5 CSS px at any distance, see OUTLINE_PX), never more than a share of the body radius. */
function hullShader(k: { value: number }): (shader: THREE.WebGLProgramParametersWithUniforms) => void {
  return (shader) => {
    shader.uniforms.uOutlineK = k;
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nuniform float uOutlineK;").replace(
      "#include <project_vertex>",
      `vec4 mvPosition = vec4( transformed, 1.0 );
vec3 nW = normal;
float bodyR = 1.0;
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
  nW = normalize( mat3( instanceMatrix ) * normal );
  bodyR = length( instanceMatrix[ 0 ].xyz );
#endif
mvPosition = modelViewMatrix * mvPosition;
float pushW = min( uOutlineK * -mvPosition.z / projectionMatrix[ 1 ][ 1 ], ${OUTLINE_MAX_SHARE.toFixed(2)} * bodyR );
mvPosition.xyz += normalize( normalMatrix * nW ) * pushW;
gl_Position = projectionMatrix * mvPosition;`,
    );
  };
}

/** The curved face patch: a small piece of the unit sphere (centre +z), carried onto each body by faceMatrix. */
function faceGeometry(): THREE.BufferGeometry {
  const grid = facePatchGrid();
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(grid.positions, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(grid.positions.slice(), 3));
  g.setAttribute("uv", new THREE.BufferAttribute(grid.uvs, 2));
  g.setIndex(new THREE.BufferAttribute(grid.index, 1));
  g.computeBoundingSphere();
  return g;
}
const FACE_GEOMETRY = faceGeometry();

/**
 * Face material shader. Every face is one instance of one mesh: the vertex shader moves the patch uv into
 * the instance's atlas cell (`uvOffset`) and passes the body colour (`faceBody`, the same linear colour the
 * body instance has). The texture's alpha cuts the marks out, and each mark's albedo is held to a cap
 * (`uFaceCap`: 1 at night, 1.4 in Cozy) times the body's own albedo luminance, so lit by the same lights and
 * fogged and tone mapped like the body it is never brighter than the body at night and stays bright and
 * clear in Cozy.
 */
function faceShader(cap: { value: number }, eyes: FaceEyeUniforms): (shader: THREE.WebGLProgramParametersWithUniforms) => void {
  return (shader) => {
    shader.uniforms.uFaceCap = cap;
    shader.uniforms.uTime = eyes.time;
    shader.uniforms.uStrikeAge = eyes.strikeAge;
    shader.uniforms.uStare = eyes.stare;
    shader.uniforms.uCalm = eyes.calm;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;\nuniform float uStrikeAge;\nuniform float uStare;\nuniform float uCalm;\nattribute vec2 uvOffset;\nattribute vec3 faceClosed;\nattribute vec4 faceBlink;\nattribute vec3 faceBody;\nattribute float faceLook;\nvarying vec3 vFaceBody;")
      .replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
#ifdef USE_MAP
  // Eyes shut? Mirrors eyesClosed in blink.ts: never under Reduced_Motion (uCalm) or while the orb stares at this face (uStare);
  // otherwise its own blink (period, phase, close, second close) or, for the scared, the strike squeeze (faceClosed.z = stagger, -1: none).
  float eyeCycle = mod( uTime + faceBlink.y, faceBlink.x );
  bool eyeBlink = eyeCycle < faceBlink.z || ( faceBlink.w >= 0.0 && eyeCycle >= faceBlink.w && eyeCycle < faceBlink.w + faceBlink.z );
  float eyeFlinchAge = uStrikeAge - faceClosed.z;
  bool eyeSqueeze = faceClosed.z >= 0.0 && eyeFlinchAge > 0.0 && eyeFlinchAge < ${FLINCH_MS.toFixed(1)};
  bool eyeAwake = uCalm > 0.5 || abs( float( gl_InstanceID ) - uStare ) < 0.5;
  vec2 cellOffset = ( !eyeAwake && ( eyeBlink || eyeSqueeze ) ) ? faceClosed.xy : uvOffset;
  vMapUv = vMapUv * ${ATLAS_CELL_UV.toFixed(4)} + cellOffset;
  vMapUv.y -= faceLook * ${(LOOK_UP_SHIFT * ATLAS_CELL_UV).toFixed(5)};
#endif
  vFaceBody = faceBody;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uFaceCap;\nvarying vec3 vFaceBody;")
      .replace(
        "#include <map_fragment>",
        `float faceInk = 0.0;
#ifdef USE_MAP
  vec4 faceTex = texture2D( map, vMapUv );
  vec3 faceRgb = faceTex.rgb / max( faceTex.a, 0.004 );
  float faceLuma = dot( faceRgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  float faceBodyLuma = dot( vFaceBody, vec3( 0.2126, 0.7152, 0.0722 ) );
  faceInk = 1.0 - smoothstep( 0.03, 0.12, faceLuma );
  faceRgb *= min( 1.0, uFaceCap * faceBodyLuma / max( faceLuma, 0.0001 ) );
  diffuseColor = vec4( faceRgb, diffuseColor.a * faceTex.a );
#endif`,
      )
      // The ink is never lit, capped or fogged: it is painted as its own dark colour (task 23.23), so eyes read at night.
      .replace("#include <opaque_fragment>", "outgoingLight = mix( outgoingLight, vec3( 0.0070, 0.0052, 0.0103 ), faceInk );\n#include <opaque_fragment>")
      .replace(
        "#include <fog_fragment>",
        `#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor * ( 1.0 - faceInk ) );
#endif`,
      );
  };
}
const BLOB_GEOMETRY = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
/** Sick bodies turn a desaturated green-grey (the red now only shows as the faint rim). */
const SICK_BODY = new THREE.Color("#77906a");
/** Uniforms the face shader reads for the eyes: time (ms), age of the latest strike (ms), stared instance (-1: none) and calm (1: Reduced_Motion, eyes stay open). */
interface FaceEyeUniforms {
  time: { value: number };
  strikeAge: { value: number };
  stare: { value: number };
  calm: { value: number };
}
/** Hidden instances keep a tiny, invertible scale so raycasting stays well defined. */
const HIDDEN_SCALE = 1e-4;

/** Latest villager positions, refreshed every frame (for crows and other ambient life). */
export interface VillagerPositions {
  paths: string[];
  x: Float32Array;
  z: Float32Array;
  visible: Uint8Array;
}
const positions: VillagerPositions = { paths: [], x: new Float32Array(0), z: new Float32Array(0), visible: new Uint8Array(0) };
export function getVillagerPositions(): Readonly<VillagerPositions> {
  return positions;
}

export interface VillagersProps {
  view: VillageViewModel;
  /** Fitted (default wide view) camera distance; villagers are sized against it. */
  fitDistance: number;
  reducedMotion: boolean;
  hovered: string | null;
  selected: string | null;
  onHover: (path: string | null) => void;
  onSelect: (path: string) => void;
}

/** The body's colour for a citizen: its pastel, tinted red while Sick. The face material uses the same colour. */
export function citizenBodyColor(c: { seed: number; redTint: boolean }, out: THREE.Color): THREE.Color {
  const p = bodyColor(c.seed);
  out.setHSL(p.hue / 360, p.saturation / 100, p.lightness / 100);
  if (c.redTint) out.lerp(SICK_BODY, 0.85);
  return out;
}

/** `noHull` keeps the low tier's outline hulls off the faces, the bodies (they have their own ink outline) and the outline itself. */
const FACE_USER_DATA = { noHull: true };
const NO_HULL = { noHull: true };
/** Settings of the ink outline material: unlit and unfogged (no lift toward the pale fog at night), not tone mapped, back faces only, no depth write. */
export const OUTLINE_MATERIAL_PARAMS = { color: INK_COLOR, side: THREE.BackSide, fog: false, toneMapped: false, transparent: true, opacity: 1, depthWrite: false } as const;
/** The outline is drawn first among the transparent things, so fog, rain and glow blend over it. */
export const OUTLINE_RENDER_ORDER = -10;
const m4 = new THREE.Matrix4();
const v3 = new THREE.Vector3();
const s3 = new THREE.Vector3();
const q4 = new THREE.Quaternion();
const qRoll = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, 1);
const NO_ROTATION = new THREE.Quaternion();
const shape = newGaitShape();
const frame: BodyFrame = { x: 0, y: 0, z: 0, radius: 1, halfHeight: 1, heading: 0, roll: 0 };
const faceSpot = newFaceSpot();
const faceM: number[] = new Array<number>(16).fill(0);
const uvScratch = { u: 0, v: 0 };
const blinkScratch = newBlinkParams();
const trem: Tremble = { x: 0, z: 0 };
const flinch = newFlinch();
/** A strike older than this (flinch length plus the longest stagger) moves nobody. */
const FLINCH_WINDOW_MS = FLINCH_MS + FLINCH_STAGGER_MS + 1;
/** Sideways turn of the face (radians) per unit of head turn or glance. */
const FACE_GLANCE = 0.07;
type Entry = { route: CitizenRoute; state: MotionState };

/**
 * Every citizen: a small pastel body (one InstancedMesh, per-instance colour, casting a tiny shadow),
 * a contact shadow blob (instanced) and its curved face patch. They stroll, huddle, limp home or gather
 * by the lantern according to the pure poses in walking.ts; all moved in one useFrame.
 */
export function Villagers({ view, fitDistance, reducedMotion, hovered, selected, onHover, onSelect }: VillagersProps) {
  const clock = useThree((st) => st.clock);
  const camera = useThree((st) => st.camera);
  const shadow = useMemo(shadowTexture, []);
  const blobMaterial = useMemo(() => new THREE.MeshBasicMaterial({ map: shadow, transparent: true, depthWrite: false }), [shadow]);
  // Toon bodies (task 23.23): a two-tone ramp lit by the scene's lights, a small soft highlight, a faint red rim when Sick.
  const rim$ = useMemo(() => ({ value: rimPulse(0, false) }), []);
  const glow$ = useMemo<GlowUniforms>(() => ({ index: { value: -1 }, level: { value: 0 }, color: { value: new THREE.Color(GLOW_GOLD) } }), []);
  const glowCache = useRef<{ path: string | null; map: Map<string, number> | null; index: number }>({ path: null, map: null, index: -1 });
  const bodyMaterial = useMemo(() => {
    const m = new THREE.MeshToonMaterial({ color: "#ffffff", gradientMap: toonGradient() });
    m.onBeforeCompile = bodyShader(rim$, glow$);
    m.customProgramCacheKey = () => "toon-body";
    return m;
  }, [rim$, glow$]);
  // The ink outline: one inverted hull, unlit, unfogged and not tone mapped (dark at night too). Transparent with no depth
  // write, so the SSAO normal pass and the depth texture (post ink outline) leave it out; drawn before other transparent things.
  const outlineK$ = useMemo(() => ({ value: 0 }), []);
  const outlineMaterial = useMemo(() => {
    const m = new THREE.MeshBasicMaterial(OUTLINE_MATERIAL_PARAMS);
    m.onBeforeCompile = hullShader(outlineK$);
    m.customProgramCacheKey = () => "citizen-ink-hull";
    return m;
  }, [outlineK$]);
  useEffect(() => () => { blobMaterial.dispose(); bodyMaterial.dispose(); outlineMaterial.dispose(); }, [blobMaterial, bodyMaterial, outlineMaterial]);
  const size = useThree((st) => st.size);
  useEffect(() => {
    outlineK$.value = (OUTLINE_PX * 2) / Math.max(size.height, 1);
  }, [outlineK$, size.height]);
  // Per-instance sick flag for the rim, on a copy of the body geometry sized to the citizens.
  const bodyGeometry = useMemo(() => {
    const g = BODY_GEOMETRY.clone();
    g.setAttribute("bodySick", new THREE.InstancedBufferAttribute(new Float32Array(view.citizens.length), 1));
    return g;
  }, [view.citizens.length]);
  useEffect(() => () => bodyGeometry.dispose(), [bodyGeometry]);
  const bodies = useRef<THREE.InstancedMesh>(null);
  const outline = useRef<THREE.InstancedMesh>(null);
  const blobs = useRef<THREE.InstancedMesh>(null);
  const tip = useRef<THREE.Group>(null);
  // All faces: one InstancedMesh, one atlas texture, one lit material (task 23.20).
  const faceMesh = useRef<THREE.InstancedMesh>(null);
  const faceCap$ = useMemo(() => ({ value: faceCap(false) }), []);
  const faceAtlasMap = useMemo(faceAtlas, []);
  const eyeUniforms = useMemo<FaceEyeUniforms>(() => ({ time: { value: 0 }, strikeAge: { value: NO_STRIKE_AGE }, stare: { value: -1 }, calm: { value: reducedMotion ? 1 : 0 } }), []);
  useLayoutEffect(() => {
    eyeUniforms.calm.value = reducedMotion ? 1 : 0;
  }, [reducedMotion, eyeUniforms]);
  const faceMaterial = useMemo(() => {
    const m = new THREE.MeshToonMaterial({
        color: "#ffffff",
        map: faceAtlasMap,
        gradientMap: toonGradient(),
        transparent: true,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
    m.onBeforeCompile = faceShader(faceCap$, eyeUniforms);
    m.customProgramCacheKey = () => "face-atlas-toon";
    return m;
  }, [faceAtlasMap, faceCap$, eyeUniforms]);
  // The patch geometry with the two per-instance attributes (atlas cell offset, body colour), sized to the citizens.
  const faceGeometry = useMemo(() => {
    const g = FACE_GEOMETRY.clone();
    g.setAttribute("uvOffset", new THREE.InstancedBufferAttribute(new Float32Array(view.citizens.length * 2), 2));
    g.setAttribute("faceClosed", new THREE.InstancedBufferAttribute(new Float32Array(view.citizens.length * 3), 3));
    g.setAttribute("faceBlink", new THREE.InstancedBufferAttribute(new Float32Array(view.citizens.length * 4), 4));
    g.setAttribute("faceBody", new THREE.InstancedBufferAttribute(new Float32Array(view.citizens.length * 3), 3));
    g.setAttribute("faceLook", new THREE.InstancedBufferAttribute(new Float32Array(view.citizens.length), 1));
    return g;
  }, [view.citizens.length]);
  useEffect(() => () => faceGeometry.dispose(), [faceGeometry]);
  useEffect(() => () => faceMaterial.dispose(), [faceMaterial]);
  const layout = villagerLayout(villagerHeight(fitDistance));
  // Routes depend on layout only (walkNetworkKey), so a message that changes faces or tints keeps them.
  const networkKey = useMemo(() => walkNetworkKey(view), [view.citizens, view.districts]);
  const network = useMemo(() => walkNetworkCached(view), [networkKey]);
  const walls = useMemo(() => wallGrid(network.obstacles), [network]);
  const states = useRef(new Map<string, Entry>());
  /** The same entries in citizen order, and the crowding state (own clocks, offsets, shown positions). */
  const entries = useRef<Entry[]>([]);
  const crowd = useRef<Crowd | null>(null);
  const crowdIndex = useRef(new Map<string, number>());
  const lastMs = useRef<number | null>(null);
  /** Atlas cell shown per citizen (-1: not written yet), districts by id, the stare target and its held crowd entry. */
  const cellOf = useMemo(() => new Int8Array(view.citizens.length).fill(-1), [view.citizens.length]);
  const districtById = useRef(new Map<string, DistrictView>());
  const staredPath = useRef("");
  const staredIndex = useRef(-1);
  const hold = useMemo(newStareHold, []);
  const prevView = useRef<VillageViewModel | null>(null);
  const pose = useMemo(newPose, []);
  // Remembered poses: one crowding frame asks for the same time up to three times.
  const poseCache = useMemo(() => createPoseCache(view.citizens.length), [view.citizens.length]);
  const poseAt = useMemo<PoseAt>(
    () => (i, tMs, out) => {
      const e = entries.current[i];
      if (e) cachedCitizenPose(poseCache, i, e.route, e.state, tMs, out);
      else out.visible = false;
    },
    [poseCache],
  );
  const citizens = view.citizens;

  // Moods follow the view; transitions start from wherever the citizen stands now (on its own clock).
  useLayoutEffect(() => {
    const t = clock.elapsedTime * 1000;
    const oldCrowd = crowd.current;
    const ownMs = (path: string): number => {
      const i = crowdIndex.current.get(path);
      return oldCrowd && i !== undefined ? oldCrowd.clock[i]! : t;
    };
    const districts = new Map(view.districts.map((d) => [d.id, d]));
    districtById.current = districts;
    staredPath.current = "";
    const next = new Map<string, Entry>();
    for (const c of view.citizens) {
      const route = network.routes.get(c.path)!;
      const old = states.current.get(c.path);
      const sameRoute = old && old.route.door[0] === route.door[0] && old.route.door[1] === route.door[1];
      const prev = sameRoute ? old.state : INITIAL_MOTION;
      const mood = citizenMood(c, districts.get(c.districtId));
      next.set(c.path, { route, state: mood === prev.mood && sameRoute ? prev : nextMotionState(route, prev, mood, ownMs(c.path)) });
    }
    for (const id of detectFreed(prevView.current, view)) {
      for (const [path, plan] of districtGathering(network, view, id)) {
        const entry = next.get(path);
        if (entry && entry.state.mood === "stroll") entry.state = nextMotionState(entry.route, entry.state, "stroll", ownMs(path), plan);
      }
    }
    const fresh = createCrowd(view.citizens.map((c) => c.seed), t);
    view.citizens.forEach((c, j) => {
      const i = crowdIndex.current.get(c.path);
      if (oldCrowd && i !== undefined) copyCrowdEntry(oldCrowd, i, fresh, j);
      // A house that grew (a new house state) may now cover the spot: appear again from the own spot.
      if (fresh.visible[j] && !wallClear(walls, fresh.x[j]!, fresh.z[j]!)) fresh.visible[j] = 0;
    });
    crowd.current = fresh;
    crowdIndex.current = new Map(view.citizens.map((c, j) => [c.path, j]));
    entries.current = view.citizens.map((c) => next.get(c.path)!);
    states.current = next;
    prevView.current = view;
    positions.paths = view.citizens.map((c) => c.path);
    positions.x = new Float32Array(view.citizens.length);
    positions.z = new Float32Array(view.citizens.length);
    positions.visible = new Uint8Array(view.citizens.length);
  }, [view, network, walls, clock]);

  // Body colours: the pastel of the seed, tinted red while Sick.
  useLayoutEffect(() => {
    const mesh = bodies.current;
    if (!mesh) return;
    const color = new THREE.Color();
    const sick = bodyGeometry.getAttribute("bodySick") as THREE.InstancedBufferAttribute;
    citizens.forEach((c, i) => {
      mesh.setColorAt(i, citizenBodyColor(c, color));
      sick.setX(i, c.redTint ? 1 : 0);
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    sick.needsUpdate = true;
  }, [citizens, bodyGeometry]);
  // The outline draws with the bodies' own matrix buffer (one upload, squash, stretch and roll included).
  useLayoutEffect(() => {
    const b = bodies.current;
    const o = outline.current;
    if (!b || !o) return;
    o.instanceMatrix = b.instanceMatrix;
    o.count = b.count;
  }, [citizens.length, bodyGeometry]);

  // Face attributes: the atlas cell of each expression and the body colour (the lit face is capped against it).
  useLayoutEffect(() => {
    const uv = faceGeometry.getAttribute("uvOffset") as THREE.InstancedBufferAttribute;
    const body = faceGeometry.getAttribute("faceBody") as THREE.InstancedBufferAttribute;
    // The atlas cell is chosen per frame (citizenExpression); this only makes the next frame rewrite every cell.
    cellOf.fill(-1);
    const color = new THREE.Color();
    citizens.forEach((c, i) => {
      citizenBodyColor(c, color);
      body.setXYZ(i, color.r, color.g, color.b);
    });
    uv.needsUpdate = true;
    body.needsUpdate = true;
  }, [citizens, faceGeometry, cellOf]);
  const night = view.ambience === "night";
  useLayoutEffect(() => {
    faceCap$.value = faceCap(night);
  }, [night, faceCap$]);
  // The raycaster must reach every face wherever the bodies walk, so the instanced bounds cover the whole scene.
  useLayoutEffect(() => {
    const m = faceMesh.current;
    if (!m) return;
    m.layers.set(FACE_LAYER);
    m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  }, [faceGeometry]);

  useFrame(() => {
    const body = bodies.current;
    const blob = blobs.current;
    if (!body || !blob) return;
    const t = clock.elapsedTime * 1000;
    const dtMs = lastMs.current === null ? 0 : clampFrameDelta(t - lastMs.current);
    lastMs.current = t;
    const cr = crowd.current;
    if (!cr || cr.n !== citizens.length) return;
    // Walking: one crowding pass (own clocks, step aside or wait, eased turns). Reduced motion: everyone
    // stands at the door, and appears there again from its own spot when motion comes back.
    // The stared-at citizen (the orb watches it, task 23.24) holds its clock and spot for as long as the stare lasts.
    const ow = getOrbWatch();
    let target = -1;
    if (!reducedMotion && stareActive(t)) {
      if (ow.starePath !== staredPath.current) {
        staredPath.current = ow.starePath;
        staredIndex.current = crowdIndex.current.get(ow.starePath) ?? -1;
      }
      target = staredIndex.current;
    } else staredPath.current = "";
    holdBegin(hold, cr, target);
    if (reducedMotion) cr.visible.fill(0);
    else stepCrowd(cr, dtMs, layout.bodyRadius, walls, poseAt);
    holdEnd(hold, cr);
    rim$.value = rimPulse(t, reducedMotion);
    // Focus glow: the instance index is looked up once per target (or crowd rebuild), then three uniforms are set.
    const gPath = getGlowTarget();
    if (gPath === null) {
      glow$.index.value = -1;
      glow$.level.value = 0;
    } else {
      const gc = glowCache.current;
      if (gc.path !== gPath || gc.map !== crowdIndex.current) {
        gc.path = gPath;
        gc.map = crowdIndex.current;
        gc.index = crowdIndex.current.get(gPath) ?? -1;
      }
      const level = gc.index < 0 ? 0 : glowEnvelope(pageNow() - getGlowStart(), reducedMotion);
      glow$.index.value = level > 0 ? gc.index : -1;
      glow$.level.value = level;
      glow$.color.value.copy(view.mode === "cursed" ? GLOW_PALE_RED : GLOW_GOLD);
    }
    const stormNow = stormElapsedMs();
    const strikeAge = stormNow === null ? Infinity : latestStrikeAge(stormDirector.strikes, stormNow);
    const uvAttr = faceGeometry.getAttribute("uvOffset") as THREE.InstancedBufferAttribute;
    const lookAttr = faceGeometry.getAttribute("faceLook") as THREE.InstancedBufferAttribute;
    const closedAttr = faceGeometry.getAttribute("faceClosed") as THREE.InstancedBufferAttribute;
    const blinkAttr = faceGeometry.getAttribute("faceBlink") as THREE.InstancedBufferAttribute;
    const closedArr = closedAttr.array as Float32Array;
    const blinkArr = blinkAttr.array as Float32Array;
    // The only per-frame eye work: three uniform numbers. A stared face keeps its eyes wide open (no blink, no squeeze).
    eyeUniforms.time.value = t;
    eyeUniforms.strikeAge.value = view.mode === "cursed" && strikeAge < FLINCH_WINDOW_MS ? strikeAge : NO_STRIKE_AGE;
    eyeUniforms.stare.value = target;
    const uvArr = uvAttr.array as Float32Array;
    const lookArr = lookAttr.array as Float32Array;
    let uvDirty = false;
    let eyesDirty = false;
    let lookDirty = false;
    const shown = selected ?? hovered;
    const faceM4 = faceMesh.current;
    const faceArr = faceM4 && faceM4.count === citizens.length ? (faceM4.instanceMatrix.array as Float32Array) : null;
    for (let i = 0; i < citizens.length; i++) {
      const c = citizens[i]!;
      const entry = entries.current[i];
      if (!entry) continue;
      if (reducedMotion) citizenPose(entry.route, entry.state, t, true, pose);
      else cachedCitizenPose(poseCache, i, entry.route, entry.state, cr.clock[i]!, pose);
      // The face the view calls for (cozy: always a smile) and, for the scared, how they react to the orb and the strikes.
      const expression = citizenExpression(view.mode, c, districtById.current.get(c.districtId), view.finished);
      const cell = expressionCell(expression);
      if (cellOf[i] !== cell) {
        cellOf[i] = cell;
        cellUvOffset(expression, uvScratch);
        uvArr[i * 2] = uvScratch.u;
        uvArr[i * 2 + 1] = uvScratch.v;
        uvDirty = true;
        // The closed-eye cell, the blink timing and the strike-squeeze stagger go with the cell, never every frame.
        const mood = blinkMood(expression);
        cellUvOffset(closedCell(expression), uvScratch);
        closedArr[i * 3] = uvScratch.u;
        closedArr[i * 3 + 1] = uvScratch.v;
        closedArr[i * 3 + 2] = mood === "scared" ? flinchStaggerMs(i) : -1;
        blinkParams(mood, c.seed, blinkScratch);
        blinkArr[i * 4] = blinkScratch.periodMs;
        blinkArr[i * 4 + 1] = blinkScratch.phaseMs;
        blinkArr[i * 4 + 2] = blinkScratch.closeMs;
        blinkArr[i * 4 + 3] = blinkScratch.secondMs;
        eyesDirty = true;
      }
      const scared = expression === "scared";
      let px = reducedMotion ? pose.x : cr.x[i]!;
      let pz = reducedMotion ? pose.z : cr.z[i]!;
      if (i === target) {
        trembleAt(t, i, layout.bodyRadius, reducedMotion, trem);
        px += trem.x;
        pz += trem.z;
      }
      let look = 0;
      if (scared && !reducedMotion) look = i === target ? 1 : glanceUpWeight(px - ow.x, pz - ow.z);
      if (lookArr[i] !== look) {
        lookArr[i] = look;
        lookDirty = true;
      }
      if (scared && strikeAge < FLINCH_WINDOW_MS) flinchAt(strikeAge - flinchStaggerMs(i), reducedMotion, flinch);
      else flinchAt(0, true, flinch);
      const heading = reducedMotion ? pose.heading : cr.heading[i]!;
      // A citizen whose file just came back waits out of sight until its house has risen (task 23.26).
      const visible = pose.visible && (reducedMotion || cr.visible[i] === 1) && !(houseRises.size > 0 && houseRises.has(c.path));
      gaitShape(pose.stride, reducedMotion ? 0 : pose.gait * cr.rate[i]!, pose.limp, reducedMotion, shape);
      const k = visible ? Math.max(pose.scale * (1 - flinch.shrink), HIDDEN_SCALE) : HIDDEN_SCALE;
      const lift = pose.hop + shape.bob + flinch.hop * FLINCH_HOP * layout.bodyRadius;
      const y = pose.y + lift;
      // Yaw, then the small sideways roll of the step; squash and stretch keep the volume.
      q4.setFromAxisAngle(UP, heading).multiply(qRoll.setFromAxisAngle(FORWARD, shape.sway));
      const wide = layout.bodyRadius * k * shape.scaleXZ;
      const tall = layout.height * k * shape.scaleY;
      m4.compose(v3.set(px, y, pz), q4, s3.set(wide, tall, wide));
      body.setMatrixAt(i, m4);
      const b = layout.bodyRadius * 2.4 * k * (1 - Math.min(lift * 4, 0.5));
      m4.compose(v3.set(px, pose.y + 0.01, pz), NO_ROTATION, s3.set(b, 1, b));
      blob.setMatrixAt(i, m4);
      if (faceArr) {
        const o = i * 16;
        if (visible && pose.scale > 0.02) {
          // The face is a curved patch of the body surface, from the body centre toward the camera (tilted up
          // at most 35 degrees), at 1.01 times the body's current radius there (squash, stretch and roll included).
          const half = tall / 2;
          frame.x = px - Math.sin(shape.sway) * Math.cos(heading) * half;
          frame.y = y + Math.cos(shape.sway) * half;
          frame.z = pz + Math.sin(shape.sway) * Math.sin(heading) * half;
          frame.radius = wide;
          frame.halfHeight = half;
          frame.heading = heading;
          frame.roll = shape.sway;
          // Turning or glancing turns the face a little sideways, staying on the surface.
          const glance = (Math.sin(heading - Math.atan2(camera.position.x - px, camera.position.z - pz)) + pose.look) * FACE_GLANCE;
          faceMatrix(frame, camera.position, glance, faceSpot, faceM);
          for (let k = 0; k < 16; k++) faceArr[o + k] = faceM[k]!;
        } else {
          // Hidden: a tiny, invertible matrix at the body keeps raycasting well defined.
          faceArr.fill(0, o, o + 16);
          faceArr[o] = faceArr[o + 5] = faceArr[o + 10] = HIDDEN_SCALE;
          faceArr[o + 12] = px;
          faceArr[o + 13] = y;
          faceArr[o + 14] = pz;
          faceArr[o + 15] = 1;
        }
      }
      if (c.path === shown && tip.current) tip.current.position.set(px, y + layout.height * shape.scaleY + 0.25, pz);
      if (i < positions.x.length) {
        positions.x[i] = px;
        positions.z[i] = pz;
        positions.visible[i] = visible ? 1 : 0;
      }
    }
    body.instanceMatrix.needsUpdate = true;
    blob.instanceMatrix.needsUpdate = true;
    if (uvDirty) uvAttr.needsUpdate = true;
    if (eyesDirty) {
      closedAttr.needsUpdate = true;
      blinkAttr.needsUpdate = true;
    }
    if (lookDirty) lookAttr.needsUpdate = true;
    if (faceArr && faceM4) faceM4.instanceMatrix.needsUpdate = true;
  });

  const pick = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (e.instanceId !== undefined && citizens[e.instanceId]) onHover(citizens[e.instanceId]!.path);
  };
  const shown = citizens.find((c) => c.path === (selected ?? hovered));
  // A click pins the card (or unpins it) and, when pinning, the Chronicler may speak the line for this citizen's state.
  const selectAndSpeak = (c: { path: string; redTint: boolean }) => {
    onSelect(c.path);
    if (c.path !== selected) speakOnClick({ kind: "citizen", sick: c.redTint });
  };
  const playing = usePlayingVoice();
  const caption = shown && selected === shown.path ? captionFor(playing, { kind: "citizen", sick: shown.redTint }, true) : null;
  if (citizens.length === 0) return null;
  return (
    <group name="villagers">
      <instancedMesh
        key={`b${citizens.length}`}
        name="citizen-bodies"
        ref={bodies}
        args={[bodyGeometry, bodyMaterial, citizens.length]}
        castShadow
        userData={NO_HULL}
        frustumCulled={false}
        onPointerOver={pick}
        onPointerMove={pick}
        onPointerOut={() => onHover(null)}
        onClick={(e) => {
          e.stopPropagation();
          if (e.instanceId !== undefined && citizens[e.instanceId]) selectAndSpeak(citizens[e.instanceId]!);
        }}
      />
      <instancedMesh
        key={`o${citizens.length}`}
        name="citizen-outline"
        ref={outline}
        args={[HULL_GEOMETRY, outlineMaterial, citizens.length]}
        userData={NO_HULL}
        renderOrder={OUTLINE_RENDER_ORDER}
        frustumCulled={false}
        raycast={() => null}
      />
      <instancedMesh key={`s${citizens.length}`} name="citizen-shadow-blobs" ref={blobs} args={[BLOB_GEOMETRY, blobMaterial, citizens.length]} frustumCulled={false} raycast={() => null} />
      <instancedMesh
        key={`f${citizens.length}`}
        name="citizen-faces"
        ref={faceMesh}
        args={[faceGeometry, faceMaterial, citizens.length]}
        userData={FACE_USER_DATA}
        renderOrder={FACE_RENDER_ORDER}
        frustumCulled={false}
        onPointerOver={(e) => {
          e.stopPropagation();
          if (e.instanceId !== undefined && citizens[e.instanceId]) onHover(citizens[e.instanceId]!.path);
        }}
        onPointerOut={() => onHover(null)}
        onClick={(e) => {
          e.stopPropagation();
          if (e.instanceId !== undefined && citizens[e.instanceId]) selectAndSpeak(citizens[e.instanceId]!);
        }}
      />
      {shown && (
        <group ref={tip}>
          <Html center style={{ pointerEvents: "none" }}>
            <CitizenCard mode={view.mode} citizen={shown} details={view.details[shown.path]} caption={caption} />
          </Html>
        </group>
      )}
    </group>
  );
}
