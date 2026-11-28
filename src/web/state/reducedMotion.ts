import { useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

/** Reads the OS-level `prefers-reduced-motion` setting. */
export function prefersReducedMotion(win: Pick<Window, "matchMedia"> | undefined = typeof window === "undefined" ? undefined : window): boolean {
  return win?.matchMedia?.(QUERY).matches ?? false;
}

/**
 * Minimal Reduced_Motion store. `override` is null until a setter call; then it wins
 * over the OS preference. Task 21.1 extends this file with persistence and a settings control.
 */
let override: boolean | null = null;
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

/** Set the value explicitly, or pass null to go back to the system preference. */
export function setReducedMotion(value: boolean | null): void {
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
