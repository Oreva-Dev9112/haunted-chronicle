import { useMemo } from "react";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { CitizenView } from "@core/view";
import { tileToWorld } from "./tiles";

const SKIN = ["#ffd9a8", "#f5c28b", "#e8b07a", "#ffe3bd"];
const textures = new Map<string, THREE.CanvasTexture>();

/** Plain face: even variants smile, odd variants are neutral. Expressions come in task 9.16. */
function faceTexture(variant: number): THREE.CanvasTexture {
  const happy = variant % 2 === 0;
  const skin = SKIN[Math.abs(variant) % SKIN.length]!;
  const key = `${skin}|${happy}`;
  const hit = textures.get(key);
  if (hit) return hit;
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d");
  if (g) {
    g.fillStyle = skin;
    g.strokeStyle = "#2a1a12";
    g.lineWidth = 3;
    g.beginPath();
    g.arc(32, 32, 28, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = "#2a1a12";
    for (const x of [22, 42]) {
      g.beginPath();
      g.arc(x, 27, 4, 0, Math.PI * 2);
      g.fill();
    }
    g.beginPath();
    if (happy) g.arc(32, 36, 12, 0.15 * Math.PI, 0.85 * Math.PI);
    else {
      g.moveTo(23, 45);
      g.lineTo(41, 45);
    }
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  textures.set(key, tex);
  return tex;
}

export interface CitizenProps {
  citizen: CitizenView;
  active: boolean;
  onHover: (path: string | null) => void;
  onSelect: (path: string) => void;
}

/** A face sprite beside the citizen's house. Hover and click reveal the tooltip. */
export function Citizen({ citizen, active, onHover, onSelect }: CitizenProps) {
  const map = useMemo(() => faceTexture(citizen.faceVariant), [citizen.faceVariant]);
  const [x, z] = tileToWorld(citizen.tile);
  return (
    <group position={[x + 0.7, 0.6, z + 0.7]}>
      <sprite
        scale={active ? [0.8, 0.8, 0.8] : [0.6, 0.6, 0.6]}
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
        <Html center position={[0, 0.7, 0]} style={{ pointerEvents: "none" }}>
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
