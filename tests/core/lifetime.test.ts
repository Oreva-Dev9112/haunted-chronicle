import { describe, expect, it } from "vitest";
import { formatSize, lifetime } from "../../src/core/lifetime";

const S = 1000;
const MIN = 60 * S;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe("lifetime", () => {
  it.each<[string, number, string]>([
    ["no time", 0, "less than a minute"],
    ["59 seconds", 59 * S, "less than a minute"],
    ["59.999 seconds", 59_999, "less than a minute"],
    ["1 minute", MIN, "1 minute"],
    ["119 seconds rounds down", 119 * S, "1 minute"],
    ["45 minutes", 45 * MIN, "45 minutes"],
    ["59 minutes 59 seconds", HOUR - S, "59 minutes"],
    ["1 hour", HOUR, "1 hour"],
    ["2 hours 59 minutes", 3 * HOUR - MIN, "2 hours"],
    ["23 hours 59 minutes", DAY - MIN, "23 hours"],
    ["1 day", DAY, "1 day"],
    ["3 days", 3 * DAY + 5 * HOUR, "3 days"],
    ["400 days", 400 * DAY, "400 days"],
  ])("%s", (_name, ms, text) => {
    expect(lifetime(1_000_000, 1_000_000 + ms)).toBe(text);
  });

  it("treats a negative or non-finite span as no time", () => {
    expect(lifetime(10 * MIN, 0)).toBe("less than a minute");
    expect(lifetime(Number.NaN, 5)).toBe("less than a minute");
  });
});

describe("formatSize", () => {
  it.each<[number, string]>([
    [0, "0 bytes"],
    [1, "1 byte"],
    [340, "340 bytes"],
    [1023, "1023 bytes"],
    [1024, "1 KB"],
    [1229, "1.2 KB"],
    [3072, "3 KB"],
    [1024 * 1024 - 1, "1 MB"],
    [1024 * 1024 * 1.5, "1.5 MB"],
    [-5, "0 bytes"],
    [Number.NaN, "0 bytes"],
  ])("%d", (bytes, text) => {
    expect(formatSize(bytes)).toBe(text);
  });
});
