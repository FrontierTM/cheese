import { describe, expect, test } from "bun:test";
import { sanitizeTitleBarMaxOverlayRect } from "@/main/window/titleBarOverlay";

describe("title bar maximize overlay geometry", () => {
  test("accepts valid CSS pixel bounds and clears with null", () => {
    expect(sanitizeTitleBarMaxOverlayRect({ top: 0, right: 46, width: 46, height: 40 })).toEqual({
      top: 0,
      right: 46,
      width: 46,
      height: 40,
    });
    expect(
      sanitizeTitleBarMaxOverlayRect({ top: 1.5, right: 0, width: 0.5, height: 0.25 }),
    ).toEqual({ top: 1.5, right: 0, width: 0.5, height: 0.25 });
    expect(sanitizeTitleBarMaxOverlayRect(null)).toBeNull();
  });

  test("rejects malformed or unsafe bounds", () => {
    expect(sanitizeTitleBarMaxOverlayRect(undefined)).toBeUndefined();
    expect(sanitizeTitleBarMaxOverlayRect("rect")).toBeUndefined();
    expect(sanitizeTitleBarMaxOverlayRect({ top: 0, right: 0, width: 46 })).toBeUndefined();
    expect(
      sanitizeTitleBarMaxOverlayRect({ top: -1, right: 0, width: 46, height: 40 }),
    ).toBeUndefined();
    expect(
      sanitizeTitleBarMaxOverlayRect({ top: 0, right: Number.NaN, width: 46, height: 40 }),
    ).toBeUndefined();
    expect(
      sanitizeTitleBarMaxOverlayRect({ top: 0, right: 0, width: 0, height: 40 }),
    ).toBeUndefined();
    expect(
      sanitizeTitleBarMaxOverlayRect({ top: 0, right: 0, width: 46, height: 10_001 }),
    ).toBeUndefined();
  });
});
