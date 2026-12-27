import { describe, expect, test } from "bun:test";
import {
  clampPreview,
  formatPreviewBuffer,
  formatPreviewNumber,
  formatPreviewString,
  formatRowPreviewHex,
} from "@/main/capture/preview/rowPreviewFormat";

describe("row preview scalar formatting", () => {
  test("clamps strings without splitting surrogate pairs", () => {
    expect(clampPreview("hello", 10)).toBe("hello");
    expect(clampPreview("hello", 4)).toBe("hel…");
    expect(clampPreview("a😀b", 3)).toBe("a…");
    expect(clampPreview("hello", 0)).toBe("");
  });

  test("formats strings with truncation and line-separator escaping", () => {
    expect(formatPreviewString("hello")).toBe('"hello"');
    expect(formatPreviewString("x".repeat(40), 5)).toBe('"xxxxx…"');
    expect(formatPreviewString("a\u2028b")).toBe('"a b"');
  });

  test("formats numbers with special and precision cases", () => {
    expect(formatPreviewNumber(Number.NaN)).toBe("NaN");
    expect(formatPreviewNumber(Number.POSITIVE_INFINITY)).toBe("Infinity");
    expect(formatPreviewNumber(Number.NEGATIVE_INFINITY)).toBe("-Infinity");
    expect(formatPreviewNumber(4)).toBe("4");
    expect(formatPreviewNumber(0.123456)).toBe("0.123");
    expect(formatPreviewNumber(0.0001234)).toBe("0.000123");
    expect(formatPreviewNumber(1234567.891)).toBe("1234567.891");
    expect(formatPreviewNumber(123456789.891)).toBe("1.23457e+8");
  });

  test("formats buffers and hex previews with byte caps", () => {
    expect(formatPreviewBuffer(new Uint8Array([1, 2, 3]))).toBe('"0x010203"');
    expect(formatPreviewBuffer(new Uint8Array(10))).toContain("(10 bytes)");
    expect(formatRowPreviewHex(Buffer.from([0xde, 0xad, 0xbe, 0xef]), 7)).toBe("0xdead…");
    expect(formatRowPreviewHex(Buffer.from([0xde, 0xad]), 20)).toBe("0xdead");
    expect(formatRowPreviewHex(Buffer.from([0xde, 0xad]), 1)).toBe("0x…");
  });
});
