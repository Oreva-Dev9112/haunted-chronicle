// Canvas textures of the graveyard (task 23.26): the atlas of the stones (one page, one cell per headstone: grey stone, a
// little moss, the file name chiselled in; one more cell for the cracked stone that every secret grave shares), and the soft
// red glow on the ground under a secret grave. Browser only (canvas); the layout and the name fitting are pure and live in death.ts.
import * as THREE from "three";
import { ATLAS, CRACK_KEY, engravedName, fitEngraving, type AtlasLayout } from "./death";

const FRONT_PX = ATLAS.cellH - ATLAS.plainPx - ATLAS.earthPx;
const FONT = (px: number): string => `700 ${px}px Georgia, "Times New Roman", serif`;

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hashOf = (s: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
};

/** Stone in one cell: a soft top-to-bottom shade, grain, then the plain and earth strips that the sides and the mound read. */
function paintStone(g: CanvasRenderingContext2D, ox: number, oy: number, rnd: () => number, base: readonly [number, number, number]): void {
  const [r, gr, b] = base;
  const grad = g.createLinearGradient(0, oy, 0, oy + FRONT_PX);
  grad.addColorStop(0, `rgb(${r + 14},${gr + 14},${b + 16})`);
  grad.addColorStop(1, `rgb(${r - 12},${gr - 12},${b - 12})`);
  g.fillStyle = grad;
  g.fillRect(ox, oy, ATLAS.cellW, FRONT_PX);
  // Grain and darker flecks.
  for (let i = 0; i < 520; i++) {
    const x = ox + rnd() * ATLAS.cellW;
    const y = oy + rnd() * FRONT_PX;
    const s = 1 + rnd() * 2.6;
    g.fillStyle = rnd() < 0.5 ? `rgba(0,0,0,${0.04 + rnd() * 0.08})` : `rgba(255,255,255,${0.03 + rnd() * 0.07})`;
    g.fillRect(x, y, s, s);
  }
  // The plain strip: the sides, the top and the back of the stone.
  g.fillStyle = `rgb(${r},${gr},${b})`;
  g.fillRect(ox, oy + FRONT_PX, ATLAS.cellW, ATLAS.plainPx);
  // The earth strip: the mound.
  const earthY = oy + FRONT_PX + ATLAS.plainPx;
  g.fillStyle = "#3f3328";
  g.fillRect(ox, earthY, ATLAS.cellW, ATLAS.earthPx);
  for (let i = 0; i < 90; i++) {
    g.fillStyle = rnd() < 0.5 ? "rgba(20,14,10,0.35)" : "rgba(110,86,62,0.3)";
    g.fillRect(ox + rnd() * ATLAS.cellW, earthY + rnd() * ATLAS.earthPx, 2 + rnd() * 3, 1 + rnd() * 2);
  }
}

/** A few green patches: the lower corners, a little along the edge of the arch. */
function paintMoss(g: CanvasRenderingContext2D, ox: number, oy: number, rnd: () => number): void {
  const spots: [number, number, number][] = [
    [0.08 + rnd() * 0.12, 0.93, 38 + rnd() * 20],
    [0.82 + rnd() * 0.12, 0.95, 30 + rnd() * 24],
    [0.3 + rnd() * 0.4, 0.99, 34 + rnd() * 16],
    [0.05 + rnd() * 0.1, 0.38 + rnd() * 0.15, 20 + rnd() * 12],
  ];
  if (rnd() < 0.6) spots.push([0.2 + rnd() * 0.5, 0.04 + rnd() * 0.06, 16 + rnd() * 10]);
  for (const [fx, fy, rad] of spots) {
    const x = ox + fx * ATLAS.cellW;
    const y = oy + fy * FRONT_PX;
    const grad = g.createRadialGradient(x, y, 0, x, y, rad);
    grad.addColorStop(0, "rgba(72,118,50,0.82)");
    grad.addColorStop(0.6, "rgba(84,124,58,0.42)");
    grad.addColorStop(1, "rgba(90,130,60,0)");
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fill();
  }
}

/** The arch of the stone, inset: a chiselled groove (dark line, light line just under it). */
function paintGroove(g: CanvasRenderingContext2D, ox: number, oy: number): void {
  const r = ATLAS.cellW / 2 - 18;
  const cx = ox + ATLAS.cellW / 2;
  const cy = oy + ATLAS.cellW / 2;
  const path = (dy: number): void => {
    g.beginPath();
    g.moveTo(cx - r, oy + FRONT_PX - 12 + dy);
    g.lineTo(cx - r, cy + dy);
    g.arc(cx, cy + dy, r, Math.PI, 0, false);
    g.lineTo(cx + r, oy + FRONT_PX - 12 + dy);
  };
  g.lineWidth = 3;
  g.strokeStyle = "rgba(255,255,255,0.28)";
  path(2);
  g.stroke();
  g.strokeStyle = "rgba(14,18,22,0.55)";
  path(0);
  g.stroke();
}

/** Chiselled text: a lighter lower edge, then darker inset letters. */
function engrave(g: CanvasRenderingContext2D, text: string, x: number, y: number, px: number): void {
  g.font = FONT(px);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = "rgba(255,255,255,0.4)";
  g.fillText(text, x + 1, y + 2.4);
  g.fillStyle = "rgba(14,18,22,0.9)";
  g.fillText(text, x, y);
  g.fillStyle = "rgba(0,0,0,0.25)";
  g.fillText(text, x - 0.6, y - 0.8);
}

/**
 * The one atlas page of every headstone: a cell per stone in layout order. Returns null where canvas is missing (tests).
 * The paper tone and the moss come from the path, so a stone looks the same every time it is built.
 */
export function drawTombAtlas(layout: AtlasLayout): HTMLCanvasElement | null {
  if (layout.width === 0 || typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = layout.width;
  canvas.height = layout.height;
  const g = canvas.getContext("2d");
  if (!g) return null;
  const cells = layout.overflow > 0 ? layout.cols * layout.rows : layout.order.length;
  for (let i = 0; i < cells; i++) {
    const path = layout.order[i];
    const rnd = prng(hashOf(path ?? `blank${i}`));
    const ox = (i % layout.cols) * ATLAS.cellW;
    const oy = Math.floor(i / layout.cols) * ATLAS.cellH;
    if (path === CRACK_KEY) {
      paintCracked(g, ox, oy);
      continue;
    }
    paintStone(g, ox, oy, rnd, [138, 142, 150]);
    paintMoss(g, ox, oy, rnd);
    if (path === undefined) continue;
    paintGroove(g, ox, oy);
    const cx = ox + ATLAS.cellW / 2;
    engrave(g, "R.I.P.", cx, oy + 74, 27);
    const fit = fitEngraving(
      engravedName(path),
      (text, px) => {
        g.font = FONT(px);
        return g.measureText(text).width;
      },
      ATLAS.cellW - 64,
    );
    engrave(g, fit.text, cx, oy + 168, fit.px);
    // A small carved line under the name.
    g.fillStyle = "rgba(14,18,22,0.6)";
    g.fillRect(cx - 34, oy + 214, 68, 3);
    g.fillStyle = "rgba(255,255,255,0.3)";
    g.fillRect(cx - 34, oy + 217, 68, 2);
  }
  return canvas;
}

/** The cracked stone in one cell: darker grey with a jagged crack that holds a saturated red (the shader makes that red glow). */
function paintCracked(g: CanvasRenderingContext2D, ox: number, oy: number): void {
  const rnd = prng(0xc7ac4);
  paintStone(g, ox, oy, rnd, [74, 77, 84]);
  // The crack: from near the top down through the middle, with two branches.
  const walk = (x: number, y: number, dy: number, steps: number): [number, number][] => {
    const pts: [number, number][] = [[x + ox, y + oy]];
    for (let i = 0; i < steps; i++) {
      x += (rnd() - 0.5) * 34;
      y += dy * (0.6 + rnd() * 0.8);
      pts.push([x + ox, y + oy]);
    }
    return pts;
  };
  const trunk = walk(150, 14, 28, 10);
  const branches = [walk(trunk[4]![0] - ox, trunk[4]![1] - oy, 18, 4), walk(trunk[7]![0] - ox, trunk[7]![1] - oy, 14, 3)];
  const stroke = (pts: [number, number][], width: number, style: string): void => {
    g.strokeStyle = style;
    g.lineWidth = width;
    g.lineJoin = "miter";
    g.lineCap = "round";
    g.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? g.moveTo(x, y) : g.lineTo(x, y)));
    g.stroke();
  };
  for (const pts of [trunk, ...branches]) {
    stroke(pts, 16, "rgba(20,6,4,0.55)");
    stroke(pts, 9, "rgb(12,4,3)");
    stroke(pts, 5, "rgb(255,34,20)");
  }
}

/** Soft round red glow for the ground under a secret grave: bright centre, nothing at the rim. */
export function drawGlowDisc(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const g = canvas.getContext("2d");
  if (!g) return null;
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, "rgba(255,70,45,0.95)");
  grad.addColorStop(0.45, "rgba(200,34,24,0.45)");
  grad.addColorStop(1, "rgba(150,20,14,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return canvas;
}

export function toTexture(canvas: HTMLCanvasElement | null, mipmaps = true): THREE.Texture {
  if (!canvas) {
    const blank = new THREE.DataTexture(new Uint8Array([140, 144, 152, 255]), 1, 1);
    blank.colorSpace = THREE.SRGBColorSpace;
    blank.needsUpdate = true;
    return blank;
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.generateMipmaps = mipmaps;
  tex.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  return tex;
}
