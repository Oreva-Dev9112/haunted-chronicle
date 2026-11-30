import { useEffect, useMemo, useRef } from "react";
import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { tileHeight } from "@core/scenery";
import type { CitizenView, Expression } from "@core/view";
import { tileToWorld } from "./tiles";
import { useReducedMotion } from "../state/reducedMotion";
import { FACE_ACTIVE_SCALE, FACE_LIFT, FACE_SIZE, faceOffsetFor } from "./sceneMath";

/**
 * Layer that holds faces. With the composer, the camera leaves this layer out, so the main render,
 * the normal pass (SSAO) and the depth texture (ink outline) never see faces; PostFx's FacePass draws
 * them into the composer after SSAO and the ink outline. Without the composer the camera sees it.
 */
export const FACE_LAYER = 1;
/** Faces draw after the other transparent things (glow discs), so nothing is added on top of them. */
export const FACE_RENDER_ORDER = 10;
const HUE_STEPS = 24;
const SICK_SKIN = "#c9d8a0";
const INK = "#3a2218";
const OUTLINE = "#b9825a";
const textures = new Map<string, THREE.CanvasTexture>();

export { FACE_SIZE };

function disc(g: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string): void {
  g.fillStyle = fill;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}

function eyes(g: CanvasRenderingContext2D, expression: Expression): void {
  for (const x of [40, 88]) {
    if (expression === "sick") {
      g.strokeStyle = INK;
      g.lineWidth = 6;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(x - 9, 48);
      g.lineTo(x + 9, 66);
      g.moveTo(x + 9, 48);
      g.lineTo(x - 9, 66);
      g.stroke();
    } else if (expression === "praying") {
      g.strokeStyle = INK;
      g.lineWidth = 6;
      g.lineCap = "round";
      g.beginPath();
      g.arc(x, 58, 9, 1.1 * Math.PI, 1.9 * Math.PI);
      g.stroke();
    } else {
      const r = expression === "scared" ? 13 : 11;
      disc(g, x, 58, r, "#ffffff");
      g.strokeStyle = INK;
      g.lineWidth = 3;
      g.stroke();
      disc(g, x + 1, 59, expression === "scared" ? 3.5 : 7, INK);
      if (expression === "happy") disc(g, x + 3, 55, 2.5, "#ffffff");
    }
  }
}

function mouth(g: CanvasRenderingContext2D, expression: Expression): void {
  g.strokeStyle = INK;
  g.fillStyle = INK;
  g.lineWidth = 6;
  g.lineCap = "round";
  g.beginPath();
  if (expression === "happy") {
    g.arc(64, 78, 16, 0.1 * Math.PI, 0.9 * Math.PI);
    g.stroke();
  } else if (expression === "scared") {
    g.ellipse(64, 92, 9, 12, 0, 0, Math.PI * 2);
    g.fill();
  } else if (expression === "sick") {
    g.moveTo(46, 94);
    g.quadraticCurveTo(55, 86, 64, 94);
    g.quadraticCurveTo(73, 102, 82, 94);
    g.stroke();
  } else {
    g.moveTo(54, 92);
    g.lineTo(74, 92);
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

/** Bubbly round face with a soft outline. One texture per pastel hue and expression (at most 24 x 5). */
function faceTexture(seed: number, expression: Expression): THREE.CanvasTexture {
  const skin = expression === "sick" ? SICK_SKIN : pastelColor(seed).css;
  const key = `${skin}|${expression}`;
  const hit = textures.get(key);
  if (hit) return hit;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d");
  if (g) {
    // soft outline: wide translucent ring under the skin disc
    disc(g, 64, 64, 60, "rgba(185,130,90,0.35)");
    disc(g, 64, 64, 55, OUTLINE);
    disc(g, 64, 64, 51, skin);
    if (expression !== "sick") {
      disc(g, 30, 80, 9, "rgba(255,120,120,0.35)");
      disc(g, 98, 80, 9, "rgba(255,120,120,0.35)");
    }
    eyes(g, expression);
    mouth(g, expression);
    if (expression === "scared") {
      // Sweat drop: a small filled tear inside the rim (a stroke here crossed the outline).
      g.fillStyle = "#6fb4e8";
      g.beginPath();
      g.moveTo(96, 26);
      g.quadraticCurveTo(103, 36, 101, 40);
      g.arc(96, 40, 5, 0, Math.PI, false);
      g.quadraticCurveTo(89, 36, 96, 26);
      g.closePath();
      g.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  textures.set(key, tex);
  return tex;
}

/** Vertical hop offset at `tSec` for a citizen seed. Reduced motion: small and slow. */
export function hopOffset(seed: number, tSec: number, reduced: boolean): number {
  const phase = ((Math.abs(seed) % 997) / 997) * Math.PI * 2;
  const speed = reduced ? 0.8 : 2.6;
  const height = reduced ? 0.015 : 0.07;
  return Math.abs(Math.sin(tSec * speed + phase)) * height;
}

let blobTexture: THREE.CanvasTexture | undefined;
function shadowTexture(): THREE.CanvasTexture {
  if (blobTexture) return blobTexture;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const g = canvas.getContext("2d");
  if (g) {
    const grad = g.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, "rgba(0,0,0,0.45)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  }
  blobTexture = new THREE.CanvasTexture(canvas);
  return blobTexture;
}

export interface CitizenProps {
  citizen: CitizenView;
  active: boolean;
  onHover: (path: string | null) => void;
  onSelect: (path: string) => void;
  /** Cursed night: the face is not fogged, so far faces stay visible against the dark fog. */
  night?: boolean;
}

/** A small bubbly face in front of the house door. Hover and click reveal the tooltip. */
export function Citizen({ citizen, active, onHover, onSelect, night = false }: CitizenProps) {
  const reduced = useReducedMotion();
  const map = useMemo(() => faceTexture(citizen.seed, citizen.expression), [citizen.seed, citizen.expression]);
  const shadow = useMemo(shadowTexture, []);
  const face = useRef<THREE.Sprite>(null);
  const blob = useRef<THREE.Mesh>(null);
  const [x, z] = tileToWorld(citizen.tile);
  const [ox, oz] = faceOffsetFor(citizen.houseState ?? "normal");
  const faceSize = FACE_SIZE;
  const base = faceSize / 2 + FACE_LIFT;
  // Scared and praying are static with reduced motion; otherwise they tremble or sway.
  const lively = !reduced && (citizen.expression === "scared" || citizen.expression === "praying");

  useEffect(() => {
    face.current?.layers.set(FACE_LAYER);
  }, []);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const h = hopOffset(citizen.seed, t, reduced);
    if (face.current) {
      face.current.position.y = base + h;
      face.current.position.x = lively ? Math.sin(t * (citizen.expression === "scared" ? 30 : 1.5)) * 0.015 : 0;
    }
    if (blob.current) blob.current.scale.setScalar(1 - h * 3);
  });

  const size = active ? faceSize * FACE_ACTIVE_SCALE : faceSize;
  return (
    <group position={[x + ox, tileHeight(citizen.tile), z + oz]}>
      <mesh ref={blob} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
        <planeGeometry args={[faceSize * 0.9, faceSize * 0.9]} />
        <meshBasicMaterial map={shadow} transparent depthWrite={false} />
      </mesh>
      <sprite
        ref={face}
        position={[0, base, 0]}
        scale={[size, size, size]}
        renderOrder={FACE_RENDER_ORDER}
        onPointerOver={(e) => {
          e.stopPropagation();
          onHover(citizen.path);
        }}
        onPointerOut={() => onHover(null)}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(citizen.path);
        }}
      >
        {/* World-space sprite: shrinks with distance, fogged like its house by day (not at night), hidden by houses in front (depthTest) but writes no depth. */}
        <spriteMaterial key={night ? "n" : "d"} map={map} transparent depthTest depthWrite={false} toneMapped={false} fog={!night} />
      </sprite>
      {active && (
        <Html center position={[0, faceSize + 0.3, 0]} style={{ pointerEvents: "none" }}>
          <div
            role="tooltip"
            style={{
              background: "rgba(20,14,10,0.9)",
              color: "#fff4e0",
              padding: "4px 8px",
              borderRadius: 6,
              font: "12px system-ui, sans-serif",
              whiteSpace: "nowrap",
            }}
          >
            <strong>{citizen.name}</strong>
            <div>{citizen.path}</div>
          </div>
        </Html>
      )}
    </group>
  );
}
