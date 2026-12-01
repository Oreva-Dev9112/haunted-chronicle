/**
 * Euclidean length of up to three components. `Math.hypot` allocates on every call in V8 (it showed as a top
 * allocator in the per-frame heap profile), so hot paths use this. Inputs here are world coordinates, far
 * from overflow, so the plain square root is exact enough.
 */
export const hyp = (a: number, b: number, c = 0): number => Math.sqrt(a * a + b * b + c * c);
