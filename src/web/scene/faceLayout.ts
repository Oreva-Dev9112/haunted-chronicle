import { hyp } from "./hyp";
import { INK_OUT_LUMA } from "./cartoon";
// Pure face layout, patch geometry and lighting rule for Citizen faces (task 23.16). No three or
// React imports, so it runs in node tests. Allocation-free where it runs every frame.
import { FACE_SURFACE_OUT, bodySurfaceDistance, facePlacement, newFaceSpot, type BodyFrame, type FaceSpot } from "./walking";

/**
 * The face is a small curved patch cut from the body's surface. Patch space: x and y run from -0.5 to
 * 0.5 across the patch (x to the right, y up), so every number below is a share of the patch size.
 * `angularSize` is the arc the patch spans, in radians, both ways (a share of the ball's surface).
 */
export const FACE_LAYOUT = {
  /**
   * Arc the patch spans (radians). The card before 23.16 spanned 0.84 rad (0.42 height over 0.5 height radius), 23.16
   * made it 1.092 rad (1.3 times), and the cartoon faces of 23.23 cover the middle of the ball at 1.4 rad (about 1.67 times).
   */
  angularSize: 1.4,
  /** Eyes: centre x (+- this), centre y (a little below the middle), half width and half height of the oval (taller than wide). */
  eyeX: 0.23,
  eyeY: -0.02,
  eyeRadius: 0.1,
  eyeHalfHeight: 0.14,
  /** Mouth: centre y, full width and stroke thickness. */
  mouthY: -0.21,
  mouthWidth: 0.24,
  mouthThickness: 0.06,
  /** Cheeks: centre x (+- this, under the outer eye corner), centre y, radius. */
  cheekX: 0.36,
  cheekY: -0.13,
  cheekRadius: 0.06,
} as const;

/**
 * Eye marks as shares of the eye radius (FACE_LAYOUT.eyeRadius), so the catchlights read at the default camera
 * distance (task 28.1). Scared pupils were 0.4 of the radius and the highlight 0.112.
 */
export const EYE_MARKS = {
  scaredPupil: 0.55,
  scaredHighlight: 0.2,
  sickHighlight: 0.16,
  happyHighlight: 0.27,
} as const;

/** Grid segments of the patch, each way. */
export const FACE_PATCH_SEGMENTS = 14;

export interface FacePatchGrid {
  /** Unit-sphere points, x y z per vertex; the patch centre is (0, 0, 1). Normals equal positions. */
  positions: Float32Array;
  uvs: Float32Array;
  index: Uint16Array;
}

/** The patch as a grid on the unit sphere: azimuth a and elevation e from the centre, each within +- angularSize / 2. */
export function facePatchGrid(segments = FACE_PATCH_SEGMENTS, angularSize: number = FACE_LAYOUT.angularSize): FacePatchGrid {
  const n = segments + 1;
  const positions = new Float32Array(n * n * 3);
  const uvs = new Float32Array(n * n * 2);
  const index = new Uint16Array(segments * segments * 6);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const u = j / segments;
      const v = i / segments; // 0 at the top
      const a = (u - 0.5) * angularSize;
      const e = (0.5 - v) * angularSize;
      const k = i * n + j;
      positions[k * 3] = Math.sin(a) * Math.cos(e);
      positions[k * 3 + 1] = Math.sin(e);
      positions[k * 3 + 2] = Math.cos(a) * Math.cos(e);
      uvs[k * 2] = u;
      uvs[k * 2 + 1] = 1 - v;
    }
  }
  let t = 0;
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * n + j;
      const b = (i + 1) * n + j;
      const c = (i + 1) * n + j + 1;
      const d = i * n + j + 1;
      index[t++] = a;
      index[t++] = b;
      index[t++] = c;
      index[t++] = a;
      index[t++] = c;
      index[t++] = d;
    }
  }
  return { positions, uvs, index };
}

/** One column of the face matrix (module level, so faceMatrix creates no closure per call). */
function putAxis(out: number[] | Float32Array, o: number, vx: number, vy: number, vz: number, sx: number, sy: number, cs: number, ss: number, ch: number, sh: number): void {
  const X = vx * sx;
  const Y = vy * sy;
  const Z = vz * sx;
  const rolledX = X * cs - Y * ss;
  const rolledY = X * ss + Y * cs;
  out[o] = rolledX * ch + Z * sh;
  out[o + 1] = rolledY;
  out[o + 2] = -rolledX * sh + Z * ch;
  out[o + 3] = 0;
}
/**
 * Column-major 4x4 matrix (three's layout) that carries the unit patch onto the body: the patch
 * centre goes to the surface point toward the camera (facePlacement: tilt at most 35 degrees, glance
 * included), and the patch follows the body's real ellipsoid (squash, stretch and roll) at
 * FACE_SURFACE_OUT times its radius, so every patch vertex lies on that scaled surface and the edges wrap with the body.
 * Returns the spot, written into `spot`. Pure and allocation-free.
 */
export function faceMatrix(
  body: BodyFrame,
  camera: { readonly x: number; readonly y: number; readonly z: number },
  glance: number,
  spot: FaceSpot,
  out: number[] | Float32Array,
): FaceSpot {
  facePlacement(body, camera, spot, glance);
  const r = Math.max(spot.surface * FACE_SURFACE_OUT, 1e-12);
  const ux = (spot.x - body.x) / r;
  const uy = (spot.y - body.y) / r;
  const uz = (spot.z - body.z) / r;
  const a = Math.max(body.radius, 1e-9);
  const b = Math.max(body.halfHeight, 1e-9);
  const ch = Math.cos(body.heading);
  const sh = Math.sin(body.heading);
  const cs = Math.cos(body.roll);
  const ss = Math.sin(body.roll);
  // World direction into the body frame (undo heading, then roll), then onto the unit sphere.
  const lx = ux * ch - uz * sh;
  const lz = ux * sh + uz * ch;
  const rx = lx * cs + uy * ss;
  const ry = -lx * ss + uy * cs;
  let fx = rx / a;
  let fy = ry / b;
  let fz = lz / a;
  const fl = hyp(fx, fy, fz) || 1;
  fx /= fl;
  fy /= fl;
  fz /= fl;
  // Patch frame on the unit sphere: forward f, right = up x f, up = f x right (never degenerate: tilt <= 35 degrees).
  let qx = fz;
  let qz = -fx;
  const ql = hyp(qx, qz) || 1;
  qx /= ql;
  qz /= ql;
  const px = fy * qz; // f x right, with right = (qx, 0, qz)
  const py = fz * qx - fx * qz;
  const pz = -fy * qx;
  const sx = a * FACE_SURFACE_OUT;
  const sy = b * FACE_SURFACE_OUT;
  // Each patch axis through the ellipsoid scale, then roll about z, then heading about y.
  putAxis(out, 0, qx, 0, qz, sx, sy, cs, ss, ch, sh);
  putAxis(out, 4, px, py, pz, sx, sy, cs, ss, ch, sh);
  putAxis(out, 8, fx, fy, fz, sx, sy, cs, ss, ch, sh);
  out[12] = body.x;
  out[13] = body.y;
  out[14] = body.z;
  out[15] = 1;
  return spot;
}

/** Scratch for callers that only need the vertex check. */
const scratchSpot = newFaceSpot();
const scratchM: number[] = new Array<number>(16).fill(0);

/** World position of a unit patch point under faceMatrix (for tests and checks). */
export function facePatchWorldPoint(
  body: BodyFrame,
  camera: { readonly x: number; readonly y: number; readonly z: number },
  glance: number,
  p: { readonly x: number; readonly y: number; readonly z: number },
  out: { x: number; y: number; z: number },
): { x: number; y: number; z: number } {
  faceMatrix(body, camera, glance, scratchSpot, scratchM);
  const m = scratchM;
  out.x = m[0]! * p.x + m[4]! * p.y + m[8]! * p.z + m[12]!;
  out.y = m[1]! * p.x + m[5]! * p.y + m[9]! * p.z + m[13]!;
  out.z = m[2]! * p.x + m[6]! * p.y + m[10]! * p.z + m[14]!;
  return out;
}

/** Ratio of a world point's distance from the body centre to the body's surface distance in that direction. */
export function surfaceRatio(body: BodyFrame, p: { readonly x: number; readonly y: number; readonly z: number }): number {
  const dx = p.x - body.x;
  const dy = p.y - body.y;
  const dz = p.z - body.z;
  const d = hyp(dx, dy, dz) || 1e-12;
  return d / bodySurfaceDistance(body, dx / d, dy / d, dz / d);
}

// ---- Lighting rule -------------------------------------------------------------------------

/** Rec. 709 luminance of a linear colour. */
export const luma = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Face marks may be this many times the body's albedo luminance in Cozy (bright and clear) and never more than the body's at night. */
export const FACE_COZY_CAP = 1.4;
export const FACE_NIGHT_CAP = 1;
/** Linear luminance of the dark ink (#14101a) used for eyes, mouth and the outline. The face shader paints it unlit, so lights, fog and the caps above never lift it. */
export const INK_LUMA = INK_OUT_LUMA;

export const faceCap = (night: boolean): number => (night ? FACE_NIGHT_CAP : FACE_COZY_CAP);

/**
 * Albedo luminance a face mark gets: the mark's own, held to the cap times the body's. The face
 * material runs the same cap in its shader and is lit by the scene's lights like the body.
 */
export function faceAlbedoLuma(bodyLuma: number, featureLuma: number, night: boolean): number {
  return Math.min(featureLuma, faceCap(night) * bodyLuma);
}

/** Final luminance of a face mark and of the body next to it under the same light (linear, fog aside). */
export function faceShade(bodyLuma: number, featureLuma: number, lightLuma: number, night: boolean): { face: number; body: number } {
  return { face: faceAlbedoLuma(bodyLuma, featureLuma, night) * lightLuma, body: bodyLuma * lightLuma };
}
