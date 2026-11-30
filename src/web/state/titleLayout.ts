import { useLayoutEffect, useState, type RefObject } from "react";
/** DOM id of the top-right button bar (`Toggles`). The title measures it to avoid overlapping it. */
export const TOOLBAR_ID = "hc-toolbar";
/** Distance of the button bar from the right window edge, and the minimum gap kept to the title. */
export const TOOLBAR_MARGIN = 12;
export const TITLE_GAP = 12;
export type TitleLayout = "inline" | "stacked";
/**
 * The title is centred at the top. It stays on the top row only while its right edge keeps
 * `TITLE_GAP` from the left edge of the button bar; otherwise it moves below the bar ("stacked").
 * Widths are measured, so the rule follows the real bar (phase, quality and sound controls).
 */
export function titleLayout(viewportW: number, titleW: number, toolbarW: number): TitleLayout {
  if (toolbarW <= 0) return "inline";
  const titleRight = viewportW / 2 + titleW / 2;
  const toolbarLeft = viewportW - TOOLBAR_MARGIN - toolbarW;
  return titleRight + TITLE_GAP <= toolbarLeft ? "inline" : "stacked";
}
/**
 * Measures the title element (pass it from a callback ref, as it mounts and unmounts with the
 * phase) and the button bar on mount, on window resize and whenever either changes size. The title's own width does not depend on the layout (it is
 * `max-content`, capped at the window), so there is no feedback loop.
 */
export function useTitleLayout(el: HTMLElement | null): TitleLayout {
  const [layout, setLayout] = useState<TitleLayout>("inline");
  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => {
      const bar = document.getElementById(TOOLBAR_ID);
      setLayout(titleLayout(window.innerWidth, el.getBoundingClientRect().width, bar?.getBoundingClientRect().width ?? 0));
    };
    measure();
    window.addEventListener("resize", measure);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    const bar = document.getElementById(TOOLBAR_ID);
    if (bar) ro?.observe(bar);
    return () => {
      window.removeEventListener("resize", measure);
      ro?.disconnect();
    };
  }, [el]);
  return layout;
}
/**
 * Publishes the bar's bottom edge as the CSS variable `--hc-toolbar-bottom` on the root element,
 * so the stacked title and the Chronicle panel sit below the bar even when it wraps.
 */
export function useToolbarMetrics(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const publish = () => root.style.setProperty("--hc-toolbar-bottom", `${Math.ceil(el.getBoundingClientRect().bottom)}px`);
    publish();
    window.addEventListener("resize", publish);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish);
    ro?.observe(el);
    return () => {
      window.removeEventListener("resize", publish);
      ro?.disconnect();
      root.style.removeProperty("--hc-toolbar-bottom");
    };
  }, [ref]);
}
