import { describe, expect, test } from "bun:test";
import {
  anchorModeForFollowTail,
  DEFAULT_FOLLOW_TAIL,
  FOLLOW_TAIL_TOP_TOLERANCE_PX,
  hasScrolledAwayFromNewest,
} from "@/renderer/lib/monitor/followTail";

describe("follow-tail autoscroll", () => {
  test("starts enabled and tolerates sub-pixel offsets at the newest row", () => {
    expect(DEFAULT_FOLLOW_TAIL).toBe(true);
    expect(hasScrolledAwayFromNewest(0)).toBe(false);
    expect(hasScrolledAwayFromNewest(FOLLOW_TAIL_TOP_TOLERANCE_PX / 2)).toBe(false);
    expect(hasScrolledAwayFromNewest(FOLLOW_TAIL_TOP_TOLERANCE_PX)).toBe(false);
  });

  test("pauses once the list scrolls off the newest row", () => {
    expect(hasScrolledAwayFromNewest(FOLLOW_TAIL_TOP_TOLERANCE_PX + 0.5)).toBe(true);
    expect(hasScrolledAwayFromNewest(44)).toBe(true);
    expect(hasScrolledAwayFromNewest(1_000)).toBe(true);
    expect(hasScrolledAwayFromNewest(-12)).toBe(false);
    expect(hasScrolledAwayFromNewest(Number.NaN)).toBe(false);
  });

  test("anchors the viewport to the newest row only while following", () => {
    expect(anchorModeForFollowTail(true)).toBe("start");
    expect(anchorModeForFollowTail(false)).toBe("end");
  });
});
