// Chronicler voice (task 12.9): the story text uses world words, never code words.
// **Validates: Requirements 14.2, 14.3, 14.4**
import { describe, expect, it } from "vitest";
import { MAX_ENTRY_WORDS, SUBJECT_SLOT, countWords, hasEmoji, templateTexts } from "@core/chronicle";

const CODE_WORDS = /\b(files?|functions?|bugs?|tests?|commits?|errors?)\b/i;

describe("Chronicler templates", () => {
  const texts = templateTexts();

  it("lists every template", () => {
    expect(texts.length).toBeGreaterThan(30);
    expect(texts).toContain(`A cry rose in the night, and ${SUBJECT_SLOT} took ill.`);
  });

  it("contain no code words as whole words, in any case or plural", () => {
    expect(texts.filter((t) => CODE_WORDS.test(t))).toEqual([]);
  });

  it("the code-word check catches plurals and case", () => {
    for (const w of ["Tests", "FILES", "bug", "Errors", "commit", "functions"]) expect(CODE_WORDS.test(`the ${w} wept`)).toBe(true);
    expect(CODE_WORDS.test("testament of the profiled")).toBe(false);
  });

  it("contain no exclamation marks and no emoji", () => {
    expect(texts.filter((t) => t.includes("!") || hasEmoji(t))).toEqual([]);
  });

  it("stay within the word limit", () => {
    expect(texts.filter((t) => countWords(t) > MAX_ENTRY_WORDS)).toEqual([]);
  });
});
