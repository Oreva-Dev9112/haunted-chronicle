import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { deriveVillagePaths } from "@core/scenery";
import type { Ambience, VillageViewModel } from "@core/view";
import { HEX_SIZE } from "./tiles";
import { SQUARE_Y, pathRibbonArrays } from "./sceneMath";
import { DRY_ROUGHNESS, WET_PATH_DARKEN, WET_PATH_ROUGHNESS, lerpTo, wetness } from "./rainMath";
import { getRainLevel } from "../state/stormFx";

/** Warm light dirt by day, the existing dark brown at night. */
export const PATH_COLORS = { day: "#c7a372", night: "#251c17" } as const;
/** Cobblestone square: warm light stone by day, the cold grey of the cursed courtyard at night. */
export const SQUARE_COLORS = { day: "#e4d3b4", night: "#6c7273" } as const;
export const SQUARE_RADIUS = HEX_SIZE * 2.3;

/**
 * Cursed only: while it rains, the surface gets darker and a little glossy (lower roughness). Updates the
 * material in place when the wetness changes; Cozy always stays dry. `dryRoughness` is the cozy value.
 */
function useWetSurface(material: THREE.MeshStandardMaterial, ambience: Ambience, dryColor: (a: Ambience) => string, dryRoughness: number): void {
  const last = useRef(-1);
  useEffect(() => {
    last.current = -1;
  }, [material, ambience]);
  useFrame(() => {
    const w = ambience === "night" ? wetness(getRainLevel()) : 0;
    if (Math.abs(w - last.current) < 0.004 && !(w === 0 && last.current !== 0)) return;
    last.current = w;
    material.roughness = lerpTo(dryRoughness, WET_PATH_ROUGHNESS, w);
    material.color.set(dryColor(ambience)).multiplyScalar(lerpTo(1, WET_PATH_DARKEN, w));
  });
}
const pathColor = (a: Ambience): string => PATH_COLORS[a];
const squareColor = (a: Ambience): string => SQUARE_COLORS[a];

/** Across-path alpha (green channel): solid in the middle, feathered to zero at both edges. */
function featherTexture(): THREE.DataTexture {
  const n = 64;
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const edge = Math.min(u, 1 - u) / 0.38;
    const t = Math.min(1, edge);
    const a = Math.round(255 * t * t * (3 - 2 * t));
    data.set([a, a, a, 255], i * 4);
  }
  const texture = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** Narrow, soft-edged dirt lanes inside districts and one road per district to the square, in one draw call. */
export function VillagePaths({ view }: { view: VillageViewModel }) {
  const feather = useMemo(featherTexture, []);
  const material = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: PATH_COLORS.day,
        alphaMap: feather,
        transparent: true,
        depthWrite: false,
        roughness: 1,
        metalness: 0,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    [feather],
  );
  useEffect(() => () => { material.dispose(); feather.dispose(); }, [material, feather]);
  useEffect(() => { material.color.set(PATH_COLORS[view.ambience]); }, [material, view.ambience]);
  useWetSurface(material, view.ambience, pathColor, DRY_ROUGHNESS);

  const geometry = useMemo(() => {
    const tileByPath = new Map(view.citizens.map((citizen) => [citizen.path, citizen.tile]));
    const paths = deriveVillagePaths(
      view.districts.map((district) => ({
        id: district.id,
        seedAnchor: district.seedAnchor,
        citizenTiles: district.citizenPaths.flatMap((path) => (tileByPath.has(path) ? [tileByPath.get(path)!] : [])),
      })),
    );
    const arrays = pathRibbonArrays(paths);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(arrays.positions, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(arrays.uvs, 2));
    const normals = new Float32Array(arrays.positions.length);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    g.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    g.setIndex(new THREE.BufferAttribute(arrays.indices, 1));
    g.computeBoundingSphere();
    return g;
  }, [view.citizens, view.districts]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  if (geometry.getIndex()!.count === 0) return null;
  return <mesh name="village-paths" geometry={geometry} material={material} receiveShadow renderOrder={1} />;
}

/** Deterministic cobblestone pattern, near white so the material colour sets the stone tone. */
function cobbleTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d");
  if (g) {
    let seed = 7;
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    g.fillStyle = "#8d8780";
    g.fillRect(0, 0, size, size);
    const stone = 26;
    for (let row = 0; row * stone * 0.86 < size + stone; row++) {
      const y = row * stone * 0.86;
      for (let col = -1; col * stone < size + stone; col++) {
        const x = col * stone + (row % 2) * stone * 0.5 + (rand() - 0.5) * 4;
        const shade = 205 + Math.floor(rand() * 45);
        g.fillStyle = `rgb(${shade},${shade - 4},${shade - 10})`;
        g.beginPath();
        g.ellipse(x, y + (rand() - 0.5) * 3, stone * (0.4 + rand() * 0.06), stone * (0.36 + rand() * 0.06), rand() * Math.PI, 0, Math.PI * 2);
        g.fill();
      }
    }
    // A ring of kerb stones finishes the edge, so the square ends deliberately on the grass.
    g.strokeStyle = "#a59c90";
    g.lineWidth = 14;
    g.beginPath();
    g.arc(size / 2, size / 2, size / 2 - 8, 0, Math.PI * 2);
    g.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

const SQUARE_GEOMETRY = new THREE.CircleGeometry(SQUARE_RADIUS, 64).rotateX(-Math.PI / 2);

/** The Castle square: cobblestones in both views, warm by day and cold grey by night. */
export function CastleSquare({ ambience }: { ambience: Ambience }) {
  const texture = useMemo(cobbleTexture, []);
  const material = useMemo(
    () => new THREE.MeshStandardMaterial({ map: texture, color: SQUARE_COLORS.day, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    [texture],
  );
  useEffect(() => () => { material.dispose(); texture.dispose(); }, [material, texture]);
  useEffect(() => { material.color.set(SQUARE_COLORS[ambience]); }, [material, ambience]);
  useWetSurface(material, ambience, squareColor, 0.95);
  return <mesh name="castle-square" geometry={SQUARE_GEOMETRY} material={material} position={[0, SQUARE_Y, 0]} receiveShadow renderOrder={1} />;
}
