import { useMemo, useRef } from "react";
import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { CitizenView, Expression } from "@core/view";
import { tileToWorld } from "./tiles";
import { useReducedMotion } from "../state/reducedMotion";

const SKIN = ["#ffd9a8", "#f5c28b", "#e8b07a", "#ffe3bd"];
const INK = "#3a2218";
const OUTLINE = "#b9825a";
const textures = new Map<string, THREE.CanvasTexture>();

/** Face height in world units: about half a house. */
export const FACE_SIZE = 0.7;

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

/** Bubbly round face with a soft outline. One texture per skin tone and expression. */
function faceTexture(variant: number, expression: Expression): THREE.CanvasTexture {
  const skin = SKIN[Math.abs(variant) % SKIN.length]!;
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
    disc(g, 64, 64, 51, expression === "sick" ? "#c9d8a0" : skin);
    if (expression !== "sick") {
      disc(g, 30, 80, 9, "rgba(255,120,120,0.35)");
      disc(g, 98, 80, 9, "rgba(255,120,120,0.35)");
    }
    eyes(g, expression);
    mouth(g, expression);
    if (expression === "scared") {
      g.strokeStyle = "#6fb4e8";
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(106, 24);
      g.quadraticCurveTo(114, 34, 106, 40);
      g.stroke();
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
  /** Grows faces on big islands, where the camera is farther away. */
  scale?: number;
}

/** A small bubbly face beside the house door. Hover and click reveal the tooltip. */
export function Citizen({ citizen, active, onHover, onSelect, scale = 1 }: CitizenProps) {
  const reduced = useReducedMotion();
  const map = useMemo(() => faceTexture(citizen.faceVariant, citizen.expression), [citizen.faceVariant, citizen.expression]);
  const shadow = useMemo(shadowTexture, []);
  const face = useRef<THREE.Sprite>(null);
  const blob = useRef<THREE.Mesh>(null);
  const [x, z] = tileToWorld(citizen.tile);
  const faceSize = FACE_SIZE * scale;
  const base = faceSize / 2 + 0.05;
  // Scared and praying are static with reduced motion; otherwise they tremble or sway.
  const lively = !reduced && (citizen.expression === "scared" || citizen.expression === "praying");

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const h = hopOffset(citizen.seed, t, reduced);
    if (face.current) {
      face.current.position.y = base + h;
      face.current.position.x = lively ? Math.sin(t * (citizen.expression === "scared" ? 30 : 1.5)) * 0.015 : 0;
    }
    if (blob.current) blob.current.scale.setScalar(1 - h * 3);
  });

  const size = active ? faceSize * 1.3 : faceSize;
  return (
    <group position={[x + 0.35, 0, z + 0.8]}>
      <mesh ref={blob} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
        <planeGeometry args={[faceSize * 0.9, faceSize * 0.9]} />
        <meshBasicMaterial map={shadow} transparent depthWrite={false} />
      </mesh>
      <sprite
        ref={face}
        position={[0, base, 0]}
        scale={[size, size, size]}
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
        <spriteMaterial map={map} transparent />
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
