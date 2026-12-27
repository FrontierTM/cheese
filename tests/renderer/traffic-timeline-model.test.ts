import { describe, expect, test } from "bun:test";
import {
  computeTimelineLayout,
  formatTimelineMetricValue,
  TIMELINE_CHART_HEIGHT,
  timelineBarHeight,
  timelineBarPath,
  timelineTickIndices,
  timelineTickLabel,
  timelineTickX,
  timelineTooltipLeft,
} from "@/renderer/lib/stats/trafficTimelineModel";

describe("traffic timeline model", () => {
  test("formats metric values by metric", () => {
    expect(formatTimelineMetricValue(1024, "bytes")).toContain("KB");
    expect(formatTimelineMetricValue(1234, "packets")).toBe("1,234");
  });

  test("computes mirrored chart layout and clamps bar widths", () => {
    const layout = computeTimelineLayout(500, 10, 100, 50);
    expect(layout.plotHeight).toBe(TIMELINE_CHART_HEIGHT - 34);
    expect(layout.zeroY).toBe(layout.plotHeight / 2 + 10);
    expect(layout.plotWidth).toBe(438);
    expect(layout.slotWidth).toBeCloseTo(43.8);
    expect(layout.barWidth).toBeCloseTo(22);
    expect(layout.scaleMax).toBe(100);

    const empty = computeTimelineLayout(0, 0, 0, 0);
    expect(empty.plotWidth).toBe(0);
    expect(empty.slotWidth).toBe(0);
    expect(empty.barWidth).toBe(1);
    expect(empty.scaleMax).toBe(1);
  });

  test("computes bar heights and SVG paths", () => {
    expect(timelineBarHeight(0, 100, 91)).toBe(0);
    expect(timelineBarHeight(1, 100, 91)).toBe(1.5);
    expect(timelineBarHeight(50, 100, 91)).toBeCloseTo(45.5);
    expect(timelineBarPath(0, 0, 10, 0, true)).toBe("");
    expect(timelineBarPath(4, 10, 10, 20, true)).toContain("Q4,10 6.5,10");
    expect(timelineBarPath(4, 10, 10, 20, false)).toContain("Q14,30 11.5,30");
  });

  test("computes tick indices, labels, positions, and tooltip clamp", () => {
    expect(timelineTickIndices(10, 120)).toEqual([]);
    expect(timelineTickIndices(10, 438)).toEqual([0, 5, 9]);
    expect(timelineTickIndices(1, 438)).toEqual([0]);
    expect(timelineTickLabel(3_723_000, 60_000)).toBe("01:02");
    expect(timelineTickLabel(3_723_500, 1000)).toBe("01:02:03");
    expect(timelineTickLabel(3_723_500, 500)).toContain(".500");
    expect(timelineTickX(0, 0, 3, 500, 20)).toBe(52);
    expect(timelineTickX(4, 2, 3, 500, 20)).toBe(490);
    expect(timelineTickX(1, 1, 3, 500, 20)).toBe(52 + 1.5 * 20);
    expect(timelineTooltipLeft(10, 500)).toBe(4);
    expect(timelineTooltipLeft(250, 500)).toBe(132);
    expect(timelineTooltipLeft(600, 500)).toBe(260);
  });
});
