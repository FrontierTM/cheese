import { describe, expect, test } from "bun:test";
import {
  appendForgeFmlMarker,
  describeForgeFmlSuffix,
  forgeFmlHandshakeSuffix,
  isValidForgeFml,
  normalizeForgeFml,
} from "@shared/protocol/forge";

describe("Forge FML marker helpers", () => {
  test("normalises plain, escaped and NUL-padded markers", () => {
    expect(normalizeForgeFml("  FML3 ")).toBe("FML3");
    expect(normalizeForgeFml("\\0FML3\\0")).toBe("FML3");
    expect(normalizeForgeFml("\\0FORGE")).toBe("FORGE");
    expect(normalizeForgeFml("\u0000FML2\u0000")).toBe("FML2");
    expect(normalizeForgeFml("\\0")).toBe("");
  });

  test("builds legacy and modern handshake suffixes", () => {
    expect(forgeFmlHandshakeSuffix("")).toBe("");
    expect(forgeFmlHandshakeSuffix("FML")).toBe("\u0000FML\u0000");
    expect(forgeFmlHandshakeSuffix("FML2")).toBe("\u0000FML2\u0000");
    expect(forgeFmlHandshakeSuffix("FML3")).toBe("\u0000FML3\u0000");
    expect(forgeFmlHandshakeSuffix("FORGE")).toBe("\u0000FORGE");
    expect(forgeFmlHandshakeSuffix("FORGE2")).toBe("\u0000FORGE2");
    expect(forgeFmlHandshakeSuffix("CUSTOM")).toBe("\u0000CUSTOM");
    expect(appendForgeFmlMarker("play.example.com", "FML3")).toBe(
      "play.example.com\u0000FML3\u0000",
    );
    expect(describeForgeFmlSuffix("FML3")).toBe("\\0FML3\\0");
    expect(describeForgeFmlSuffix("FORGE")).toBe("\\0FORGE");
  });

  test("validates printable ASCII tokens without spaces", () => {
    expect(isValidForgeFml("")).toBe(true);
    expect(isValidForgeFml("FML3")).toBe(true);
    expect(isValidForgeFml("\\0FORGE2\\0")).toBe(true);
    expect(isValidForgeFml("CUSTOM_1.2")).toBe(true);
    expect(isValidForgeFml("has space")).toBe(false);
    expect(isValidForgeFml("tab\tmarker")).toBe(false);
    expect(isValidForgeFml("A".repeat(65))).toBe(false);
  });
});
