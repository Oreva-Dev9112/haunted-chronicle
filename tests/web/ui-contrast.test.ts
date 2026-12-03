// Contrast of every UI text/background pair after the haunted restyle (tasks 34.2 to 34.4), and a drift check
// that the colours repeated in theme.css match the constants in theme.ts.
// **Validates: Requirements 30.5, 30.7, 30.8**
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as t from "../../src/web/ui/theme";

const channel = (v: number): number => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const luminance = (hex: string): number => {
  const [r, g, b] = rgb(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
/** Foreground colour drawn at `alpha` over `bg`, as a hex colour. */
function over(fg: string, bg: string, alpha: number): string {
  const b = rgb(bg);
  return "#" + rgb(fg).map((v, i) => Math.round(v * alpha + b[i]! * (1 - alpha)).toString(16).padStart(2, "0")).join("");
}

const VELLUM = [t.SCROLL_VELLUM_TOP, t.SCROLL_VELLUM_BOTTOM];
// Wood stops of `.hc-btn` (top, middle, bottom) and candle stops of its pressed state, from theme.css.
const WOOD = [t.BUTTON_WOOD_TOP, "#2b1a0d", t.BUTTON_WOOD_BOTTOM];
const CANDLE = ["#ffd27a", t.BUTTON_CANDLE_FILL, "#d98f2e"];
const SCROLL_TOGGLE = ["#120c07", "#3a2815", "#2a1d12"];

describe("UI text contrast is at least 4.5:1", () => {
  const pairs: [string, string, string][] = [];
  for (const bg of VELLUM) {
    pairs.push(["scroll ink", t.SCROLL_INK, bg], ["evidence ink", t.SCROLL_EVIDENCE_INK, bg], ["sick ink", t.SCROLL_SICK_INK, bg]);
    // Card headings, labels, hint text, Settings menu text and the Chronicler caption use SCROLL_INK on the card vellum.
    // Path lines (0.8) and the empty-Chronicle line (0.75) are drawn translucent.
    pairs.push(["path line at 0.8", over(t.SCROLL_INK, bg, 0.8), bg], ["blank page line at 0.75", over(t.SCROLL_INK, bg, 0.75), bg]);
  }
  for (const bg of WOOD) pairs.push(["button text", t.BUTTON_TEXT, bg], ["select option text", t.BUTTON_TEXT, bg]);
  for (const bg of CANDLE) pairs.push(["pressed button text", t.BUTTON_CANDLE_TEXT, bg]);
  for (const bg of SCROLL_TOGGLE) pairs.push(["Chronicle toggle text", t.SCROLL_INK, bg]);
  pairs.push(["Finish button", "#f6e9c8", "#2a1a12"]);
  for (const [name, fg, bg] of pairs) {
    it(`${name} ${fg} on ${bg}`, () => {
      expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe("theme.css repeats the theme.ts colours", () => {
  const css = readFileSync("src/web/ui/theme.css", "utf8").toLowerCase();
  const rule = (selector: string): string => {
    const start = css.indexOf(selector + " {");
    expect(start).toBeGreaterThanOrEqual(0);
    return css.slice(start, css.indexOf("}", start));
  };
  it("button colours", () => {
    const btn = rule(".hc-btn");
    expect(btn).toContain(`color: ${t.BUTTON_TEXT} !important`);
    expect(btn).toContain(t.BUTTON_WOOD_TOP);
    expect(btn).toContain(t.BUTTON_WOOD_BOTTOM);
    expect(btn).toContain(`border: 1px solid ${t.BUTTON_EDGE}`);
    expect(css).toContain(`color: ${t.BUTTON_CANDLE_TEXT} !important`);
    expect(css).toContain(t.BUTTON_CANDLE_FILL);
    expect(css).toContain(`outline: 2px solid ${t.BUTTON_FOCUS}`);
  });
  it("scroll colours", () => {
    const sheet = rule(".hc-scroll-sheet");
    expect(sheet).toContain(`color: ${t.SCROLL_INK}`);
    expect(sheet).toContain(`${t.SCROLL_VELLUM_TOP} 0%`);
    expect(sheet).toContain(`${t.SCROLL_VELLUM_BOTTOM} 100%`);
    expect(css).toContain(`border: 1px solid ${t.SCROLL_EDGE} !important`);
  });
});
