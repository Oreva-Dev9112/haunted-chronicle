import { useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

/** Reads the OS-level `prefers-reduced-motion` setting. */
export function prefersReducedMotion(win: Pick<Window, "matchMedia"> | undefined = typeof window === "undefined" ? undefined : window): boolean {
  return win?.matchMedia?.(QUERY).matches ?? false;
}

/** localStorage key for the user's explicit choice: "on" or "off". Absent means follow the system (req 18.2, 18.4). */
export const REDUCED_MOTION_STORAGE_KEY = "haunted-chronicle:reduced-motion";

/** The page's localStorage, or undefined when there is none or reading it throws (private mode, sandboxed frames). */
function storage(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : (window.localStorage ?? undefined);
  } catch {
    return undefined;
  }
}

/** Reads the stored choice; anything other than "on"/"off" (or a storage error) means no choice. */
export function readStoredReducedMotion(): boolean | null {
  try {
    const v = storage()?.getItem(REDUCED_MOTION_STORAGE_KEY);
    return v === "on" ? true : v === "off" ? false : null;
  } catch {
    return null;
  }
}

function writeStoredReducedMotion(value: boolean | null): void {
  try {
    const s = storage();
    if (!s) return;
    if (value === null) s.removeItem(REDUCED_MOTION_STORAGE_KEY);
    else s.setItem(REDUCED_MOTION_STORAGE_KEY, value ? "on" : "off");
  } catch {
    // Quota or privacy errors: the choice still applies for this page, it just is not remembered.
  }
}

/**
 * Reduced_Motion store. `override` is the user's explicit choice (loaded from localStorage);
 * while it is null the OS `prefers-reduced-motion` preference decides.
 */
let override: boolean | null = readStoredReducedMotion();
let systemValue = prefersReducedMotion();
const listeners = new Set<() => void>();
let mq: MediaQueryList | undefined;

function emit(): void {
  for (const l of [...listeners]) l();
}

function onSystemChange(): void {
  const next = prefersReducedMotion();
  if (next === systemValue) return;
  systemValue = next;
  emit();
}

/** Current effective value: explicit setting if any, else the system preference. */
export function getReducedMotion(): boolean {
  return override ?? systemValue;
}

/** Set the value explicitly (persisted), or pass null to go back to the system preference (stored choice removed). */
export function setReducedMotion(value: boolean | null): void {
  writeStoredReducedMotion(value);
  if (override === value) return;
  override = value;
  emit();
}

export function subscribeReducedMotion(listener: () => void): () => void {
  if (listeners.size === 0 && typeof window !== "undefined" && window.matchMedia) {
    mq = window.matchMedia(QUERY);
    mq.addEventListener("change", onSystemChange);
    onSystemChange();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && mq) {
      mq.removeEventListener("change", onSystemChange);
      mq = undefined;
    }
  };
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, getReducedMotion, () => false);
}
