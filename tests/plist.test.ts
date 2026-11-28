import { describe, expect, test } from "bun:test";
import { arr, bool, data, dict, encodePlist, int, str } from "../src/plist.ts";

describe("encodePlist", () => {
  test("escapes string markup and emits booleans and integers", () => {
    const xml = encodePlist(
      dict([
        ["note", str(`a & b < c > d "e"`)],
        ["on", bool(true)],
        ["off", bool(false)],
        ["n", int(1)],
        ["empty", arr([])],
      ]),
    );
    expect(xml).toContain("<string>a &amp; b &lt; c &gt; d &quot;e&quot;</string>");
    expect(xml).toContain("<true/>");
    expect(xml).toContain("<false/>");
    expect(xml).toContain("<integer>1</integer>");
    expect(xml).toContain("<array/>");
    expect(xml.startsWith(`<?xml version="1.0" encoding="UTF-8"?>`)).toBe(true);
  });

  test("round-trips data bytes through base64", () => {
    const bytes = Uint8Array.from([0, 1, 255, 16, 32]);
    const xml = encodePlist(data(bytes));
    const match = xml.match(/<data>([\s\S]*?)<\/data>/);
    expect(match).not.toBeNull();
    const decoded = Buffer.from((match?.[1] ?? "").replace(/\s/g, ""), "base64");
    expect(Uint8Array.from(decoded)).toEqual(bytes);
  });

  test("rejects a non-integer", () => {
    expect(() => int(1.5)).toThrow(/plist integer/);
  });
});
