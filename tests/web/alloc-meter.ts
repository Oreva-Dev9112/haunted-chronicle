// Test helper: counts the bytes a function allocates, using V8's sampling heap profiler through the
// inspector (it reports allocations that were already collected as well, so it works without --expose-gc).
// The figure is statistical (sampled every `interval` bytes); use it to compare against generous limits.
import { Session } from "node:inspector/promises";
interface ProfileNode {
  selfSize: number;
  children: ProfileNode[];
  callFrame: { functionName: string };
}
function total(n: ProfileNode): number {
  let sum = n.selfSize;
  for (const c of n.children) sum += total(c);
  return sum;
}
function byFunction(n: ProfileNode & { callFrame: { functionName: string; lineNumber: number } }, into: Map<string, number>): void {
  const k = `${n.callFrame.functionName || "(anon)"}:${n.callFrame.lineNumber + 1}`;
  into.set(k, (into.get(k) ?? 0) + n.selfSize);
  for (const c of n.children) byFunction(c as never, into);
}
/** Bytes allocated while `fn` runs (estimate), and the allocating functions ranked. */
export async function allocationReport(fn: () => void, interval = 256): Promise<{ bytes: number; top: [string, number][] }> {
  const session = new Session();
  session.connect();
  try {
    await session.post("HeapProfiler.enable");
    await session.post("HeapProfiler.startSampling", { samplingInterval: interval, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    fn();
    const { profile } = await session.post("HeapProfiler.stopSampling");
    const map = new Map<string, number>();
    byFunction(profile.head as never, map);
    return { bytes: total(profile.head as ProfileNode), top: [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12) };
  } finally {
    session.disconnect();
  }
}
/** Bytes allocated while `fn` runs (estimate). */
export async function allocatedBytes(fn: () => void, interval = 256): Promise<number> {
  const session = new Session();
  session.connect();
  try {
    await session.post("HeapProfiler.enable");
    await session.post("HeapProfiler.startSampling", { samplingInterval: interval, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    fn();
    const { profile } = await session.post("HeapProfiler.stopSampling");
    return total(profile.head as ProfileNode);
  } finally {
    session.disconnect();
  }
}
