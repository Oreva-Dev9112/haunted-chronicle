// The latest lightning strike, for the bats and crows (task 23.27). Written by StormFx when a strike is made, read by the bat
// flock and the fence crows in useFrame. Times are the R3F clock's ms (`clock.elapsedTime * 1000`). Presentation only.
export interface Startle {
  /** Goes up on every strike. */
  seq: number;
  /** When the flash lands (R3F clock ms). */
  atMs: number;
  /** Where the bolt lands (world units), and the island's world radius used for the "nearby" rule. */
  x: number;
  z: number;
  worldRadius: number;
}
const startle: Startle = { seq: 0, atMs: -1e12, x: 0, z: 0, worldRadius: 0 };
export const getStartle = (): Readonly<Startle> => startle;
export function recordStartle(atMs: number, x: number, z: number, worldRadius: number): void {
  startle.seq++;
  startle.atMs = atMs;
  startle.x = x;
  startle.z = z;
  startle.worldRadius = worldRadius;
}
/** Test helper. */
export function resetStartle(): void {
  startle.seq = 0;
  startle.atMs = -1e12;
}
