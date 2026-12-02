// The ghost pool (task 23.26). Every pale ghost in the village (the one that rises from a dying house, the one that comes
// back to a revived house, the faint one that sits beside a stone) is a slot of this pool, drawn by `GhostLayer` as ONE
// instanced mesh. Reuse it for more ghosts (task 23.27: ghosts rising from graves):
//
//   const slot = acquireGhost();            // -1 when all GHOST_CAP slots are taken: draw nothing then
//   setGhost(slot, x, y, z, size, alpha);   // each frame: feet at (x, y, z), `size` tall in world units, alpha 0..1
//   releaseGhost(slot);                     // when it is gone
//
// `squat` (0..1, optional) sits the ghost down (a shorter, rounder shape). Ghosts turn to face the camera by themselves.
// Allocation-free: plain typed arrays, no objects per ghost.

export const GHOST_CAP = 48;

export interface GhostPool {
  used: Uint8Array;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  size: Float32Array;
  alpha: Float32Array;
  squat: Float32Array;
  /** Slots in use. */
  live: number;
}
export const newGhostPool = (cap = GHOST_CAP): GhostPool => ({
  used: new Uint8Array(cap),
  x: new Float32Array(cap),
  y: new Float32Array(cap),
  z: new Float32Array(cap),
  size: new Float32Array(cap),
  alpha: new Float32Array(cap),
  squat: new Float32Array(cap),
  live: 0,
});
export const ghosts: GhostPool = newGhostPool();

/** A free slot (invisible until `setGhost` gives it an alpha), or -1 when the pool is full. */
export function acquireGhost(pool: GhostPool = ghosts): number {
  for (let i = 0; i < pool.used.length; i++) {
    if (pool.used[i] === 0) {
      pool.used[i] = 1;
      pool.alpha[i] = 0;
      pool.squat[i] = 0;
      pool.live++;
      return i;
    }
  }
  return -1;
}
export function releaseGhost(slot: number, pool: GhostPool = ghosts): void {
  if (slot < 0 || slot >= pool.used.length || pool.used[slot] === 0) return;
  pool.used[slot] = 0;
  pool.alpha[slot] = 0;
  pool.live--;
}
export function setGhost(slot: number, x: number, y: number, z: number, size: number, alpha: number, squat = 0, pool: GhostPool = ghosts): void {
  if (slot < 0 || slot >= pool.used.length) return;
  pool.x[slot] = x;
  pool.y[slot] = y;
  pool.z[slot] = z;
  pool.size[slot] = size;
  pool.alpha[slot] = alpha;
  pool.squat[slot] = squat;
}
export function resetGhosts(pool: GhostPool = ghosts): void {
  pool.used.fill(0);
  pool.alpha.fill(0);
  pool.live = 0;
}

/**
 * Writes the instance matrices and alphas of the visible ghosts (alpha above 0.003) into `matrices` (16 floats each) and
 * `alphas`, turned toward (cx, cz); returns how many were written. Allocation-free.
 */
export function packGhosts(pool: GhostPool, cx: number, cz: number, matrices: Float32Array, alphas: Float32Array): number {
  let n = 0;
  for (let i = 0; i < pool.used.length; i++) {
    if (pool.used[i] === 0 || pool.alpha[i]! <= 0.003) continue;
    const dx = cx - pool.x[i]!;
    const dz = cz - pool.z[i]!;
    const yaw = Math.atan2(dx, dz);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const k = pool.size[i]!;
    const ky = k * (1 - 0.32 * pool.squat[i]!);
    const kx = k * (1 + 0.12 * pool.squat[i]!);
    const o = n * 16;
    matrices[o] = c * kx;
    matrices[o + 1] = 0;
    matrices[o + 2] = -s * kx;
    matrices[o + 3] = 0;
    matrices[o + 4] = 0;
    matrices[o + 5] = ky;
    matrices[o + 6] = 0;
    matrices[o + 7] = 0;
    matrices[o + 8] = s * kx;
    matrices[o + 9] = 0;
    matrices[o + 10] = c * kx;
    matrices[o + 11] = 0;
    matrices[o + 12] = pool.x[i]!;
    matrices[o + 13] = pool.y[i]!;
    matrices[o + 14] = pool.z[i]!;
    matrices[o + 15] = 1;
    alphas[n] = pool.alpha[i]!;
    n++;
  }
  return n;
}
