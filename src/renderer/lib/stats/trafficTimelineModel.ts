import { formatBytes, formatClock, formatCount } from "@/renderer/lib/text/format";

export const TIMELINE_CHART_HEIGHT = 216;
export const TIMELINE_PLOT_LEFT = 52;
export const TIMELINE_PLOT_RIGHT = 10;
export const TIMELINE_PLOT_TOP = 10;
export const TIMELINE_PLOT_BOTTOM = 24;
export const TIMELINE_TOOLTIP_WIDTH = 236;

export type TimelineMetric = "bytes" | "packets";

export function formatTimelineMetricValue(value: number, metric: TimelineMetric): string {
  return metric === "bytes" ? formatBytes(value) : formatCount(value);
}

export interface TimelineLayout {
  plotWidth: number;
  plotHeight: number;
  zeroY: number;
  halfHeight: number;
  slotWidth: number;
  barWidth: number;
  scaleMax: number;
}

/** Compute the mirrored bar chart geometry for a given container width and bucket count. */
export function computeTimelineLayout(
  width: number,
  count: number,
  maxIncoming: number,
  maxOutgoing: number,
): TimelineLayout {
  const plotWidth = Math.max(0, width - TIMELINE_PLOT_LEFT - TIMELINE_PLOT_RIGHT);
  const plotHeight = TIMELINE_CHART_HEIGHT - TIMELINE_PLOT_TOP - TIMELINE_PLOT_BOTTOM;
  const zeroY = TIMELINE_PLOT_TOP + plotHeight / 2;
  const halfHeight = plotHeight / 2;
  const slotWidth = count > 0 ? plotWidth / count : 0;
  const barWidth = Math.max(1, Math.min(22, slotWidth * (count > 90 ? 0.86 : 0.7)));
  const maxValue = Math.max(maxIncoming, maxOutgoing);
  const scaleMax = maxValue > 0 ? maxValue : 1;
  return { plotWidth, plotHeight, zeroY, halfHeight, slotWidth, barWidth, scaleMax };
}

/** Minimum visible bar height for a non-zero bucket. */
export function timelineBarHeight(value: number, scaleMax: number, halfHeight: number): number {
  return value > 0 ? Math.max(1.5, (value / scaleMax) * halfHeight) : 0;
}

/** Rounded outer tip, square base: incoming bars grow up, outgoing bars grow down. */
export function timelineBarPath(
  x: number,
  yTop: number,
  width: number,
  height: number,
  roundedTop: boolean,
): string {
  const radius = Math.max(0, Math.min(2.5, width / 2, height));
  if (height <= 0) return "";
  if (roundedTop) {
    return [
      `M${x},${yTop + height}`,
      `L${x},${yTop + radius}`,
      `Q${x},${yTop} ${x + radius},${yTop}`,
      `L${x + width - radius},${yTop}`,
      `Q${x + width},${yTop} ${x + width},${yTop + radius}`,
      `L${x + width},${yTop + height}`,
      "Z",
    ].join(" ");
  }
  return [
    `M${x},${yTop}`,
    `L${x + width},${yTop}`,
    `L${x + width},${yTop + height - radius}`,
    `Q${x + width},${yTop + height} ${x + width - radius},${yTop + height}`,
    `L${x + radius},${yTop + height}`,
    `Q${x},${yTop + height} ${x},${yTop + height - radius}`,
    "Z",
  ].join(" ");
}

/** Evenly spaced X-axis tick bucket indices, empty when the plot is too narrow. */
export function timelineTickIndices(count: number, plotWidth: number): number[] {
  if (plotWidth <= 120 || count <= 0) return [];
  const tickCount = Math.min(6, Math.max(2, Math.floor(plotWidth / 120)));
  const indices = new Set<number>();
  for (let tick = 0; tick < tickCount; tick += 1) {
    indices.add(Math.round((tick * (count - 1)) / (tickCount - 1)));
  }
  return [...indices].sort((a, b) => a - b);
}

export function timelineTickLabel(start: number, bucketMs: number): string {
  const clock = formatClock(start);
  if (bucketMs >= 60_000) return clock.slice(0, 5);
  if (bucketMs >= 1000) return clock.slice(0, 8);
  return clock;
}

export function timelineTickX(
  index: number,
  position: number,
  totalTicks: number,
  width: number,
  slotWidth: number,
): number {
  if (position === 0) return TIMELINE_PLOT_LEFT;
  if (position === totalTicks - 1) return width - TIMELINE_PLOT_RIGHT;
  return TIMELINE_PLOT_LEFT + (index + 0.5) * slotWidth;
}

export function timelineTooltipLeft(centerX: number, containerWidth: number): number {
  return Math.min(
    Math.max(centerX - TIMELINE_TOOLTIP_WIDTH / 2, 4),
    Math.max(4, containerWidth - TIMELINE_TOOLTIP_WIDTH - 4),
  );
}
