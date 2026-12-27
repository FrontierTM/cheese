import type { PacketSummary } from "@shared/contracts/models";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useId,
  useMemo,
  useState,
} from "react";
import { Select } from "@/renderer/components/ui/forms/select/Select";
import { useElementWidthRef } from "@/renderer/lib/hooks/useElementWidth";
import { buildTimeline, type TimelineBucket, timelineBucketChoices } from "@/renderer/lib/stats";
import {
  computeTimelineLayout,
  formatTimelineMetricValue,
  TIMELINE_CHART_HEIGHT,
  TIMELINE_PLOT_LEFT,
  TIMELINE_PLOT_RIGHT,
  TIMELINE_PLOT_TOP,
  TIMELINE_TOOLTIP_WIDTH,
  type TimelineMetric,
  timelineBarHeight,
  timelineBarPath,
  timelineTickIndices,
  timelineTickLabel,
  timelineTickX,
  timelineTooltipLeft,
} from "@/renderer/lib/stats/trafficTimelineModel";
import {
  formatBucketWidth,
  formatBytes,
  formatClock,
  formatCount,
} from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import {
  DirectionSwatch,
  type SegmentedOption,
  SegmentedRadio,
  STATS_CARD,
  TRAFFIC_LABEL,
} from "./StatsUi";

const METRIC_OPTIONS: readonly SegmentedOption<TimelineMetric>[] = [
  { value: "bytes", label: "Bandwidth" },
  { value: "packets", label: "Packets" },
];

interface TrafficTimelineProps {
  packets: readonly PacketSummary[];
}

/**
 * Mirrored bandwidth / packet-rate chart: server → client grows above the
 * center line (mint), client → server below it (coral). Hover or focus and use
 * the arrow keys to inspect individual buckets.
 */
export function TrafficTimeline({ packets }: TrafficTimelineProps) {
  const [metric, setMetric] = useState<TimelineMetric>("bytes");
  const [bucketChoice, setBucketChoice] = useState<number | "auto">("auto");
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const gradientId = useId().replace(/:/g, "");
  const incomingGradientId = `timeline-incoming-${gradientId}`;
  const outgoingGradientId = `timeline-outgoing-${gradientId}`;

  const choiceInfo = useMemo(() => timelineBucketChoices(packets), [packets]);
  const autoSelected = bucketChoice === "auto" || !choiceInfo.choices.includes(bucketChoice);
  const bucketMs = autoSelected ? choiceInfo.autoBucketMs : bucketChoice;
  const timeline = useMemo(() => buildTimeline(packets, { bucketMs }), [packets, bucketMs]);
  const [chartRef, width] = useElementWidthRef<HTMLDivElement>();

  const buckets = timeline.buckets;
  const count = buckets.length;
  const bucketLabel = formatBucketWidth(timeline.bucketMs);
  const maxIncoming = metric === "bytes" ? timeline.maxIncomingBytes : timeline.maxIncomingPackets;
  const maxOutgoing = metric === "bytes" ? timeline.maxOutgoingBytes : timeline.maxOutgoingPackets;
  const activeIndex = hoverIndex !== null && hoverIndex < count ? hoverIndex : null;
  const activeBucket = activeIndex !== null ? (buckets[activeIndex] ?? null) : null;

  const { plotWidth, plotHeight, zeroY, halfHeight, slotWidth, barWidth, scaleMax } =
    computeTimelineLayout(width, count, maxIncoming, maxOutgoing);
  const tickIndices = timelineTickIndices(count, plotWidth);

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (count === 0 || plotWidth <= 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const index = Math.floor((event.clientX - rect.left - TIMELINE_PLOT_LEFT) / slotWidth);
    setHoverIndex(index >= 0 && index < count ? index : null);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<SVGSVGElement>) => {
    if (count === 0) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const delta = event.key === "ArrowLeft" ? -1 : 1;
      setHoverIndex((current) => {
        if (current === null) return delta > 0 ? 0 : count - 1;
        return Math.max(0, Math.min(count - 1, current + delta));
      });
      return;
    }
    if (event.key === "Escape") {
      setHoverIndex(null);
    }
  };

  const subtitle =
    metric === "bytes"
      ? `Payload bandwidth per ${bucketLabel} bucket · server → client above, client → server below`
      : `Packet count per ${bucketLabel} bucket · server → client above, client → server below`;

  return (
    <section
      aria-label="Traffic over time"
      className={cn(STATS_CARD, "flex flex-col overflow-hidden")}
    >
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2.5 border-b border-line/70 px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-cream">
            Traffic over time
          </h3>
          <p className="mt-0.5 text-[11.5px] leading-snug text-cream-faint">{subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedRadio
            label="Timeline metric"
            value={metric}
            options={METRIC_OPTIONS}
            onChange={setMetric}
          />
          <Select
            aria-label="Timeline bucket size"
            title="Timeline bucket size"
            value={autoSelected ? "auto" : String(bucketMs)}
            options={[
              { value: "auto", label: `Auto (${formatBucketWidth(choiceInfo.autoBucketMs)})` },
              ...choiceInfo.choices.map((choice) => ({
                value: String(choice),
                label: formatBucketWidth(choice),
              })),
            ]}
            onChange={(next) => {
              setBucketChoice(next === "auto" ? "auto" : Number(next));
              setHoverIndex(null);
            }}
            searchable={false}
            placeholder="Auto"
            wrapperClassName="shrink-0"
            className="h-7 rounded-md border-line bg-ink/55 pl-2.5 pr-2 font-mono text-[11px] font-normal text-cream-dim"
            menuClassName="font-mono"
          />
        </div>
      </header>

      <div className="flex flex-1 flex-col px-4 pb-3 pt-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-cream-dim">
          <span className="inline-flex items-center gap-1.5">
            <DirectionSwatch direction="incoming" />
            {TRAFFIC_LABEL.incoming}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <DirectionSwatch direction="outgoing" />
            {TRAFFIC_LABEL.outgoing}
          </span>
          <span className="ml-auto font-mono text-[10.5px] tabular-nums text-cream-faint">
            Peak per {bucketLabel}:{" "}
            <span className="text-mint">{formatTimelineMetricValue(maxIncoming, metric)}</span> ↓ ·{" "}
            <span className="text-coral">{formatTimelineMetricValue(maxOutgoing, metric)}</span> ↑
          </span>
        </div>

        <div ref={chartRef} className="relative mt-2 h-[216px] w-full">
          {width > 0 && count > 0 ? (
            <>
              <svg
                width={width}
                height={TIMELINE_CHART_HEIGHT}
                viewBox={`0 0 ${width} ${TIMELINE_CHART_HEIGHT}`}
                role="img"
                // biome-ignore lint/a11y/noNoninteractiveTabindex: the plot is a focusable chart; arrow keys move a bucket cursor for keyboard users
                tabIndex={0}
                aria-label={`Traffic timeline with ${count} buckets of ${bucketLabel}. Server to client peak ${formatTimelineMetricValue(maxIncoming, metric)} per bucket; client to server peak ${formatTimelineMetricValue(maxOutgoing, metric)} per bucket. Use the left and right arrow keys to inspect buckets.`}
                className="block cursor-crosshair touch-none select-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-cheese/50"
                onPointerMove={handlePointerMove}
                onPointerLeave={() => setHoverIndex(null)}
                onKeyDown={handleKeyDown}
                onBlur={() => setHoverIndex(null)}
              >
                <defs>
                  <linearGradient id={incomingGradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#3ad9a5" stopOpacity="0.95" />
                    <stop offset="100%" stopColor="#3ad9a5" stopOpacity="0.5" />
                  </linearGradient>
                  <linearGradient id={outgoingGradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#ff7166" stopOpacity="0.5" />
                    <stop offset="100%" stopColor="#ff7166" stopOpacity="0.95" />
                  </linearGradient>
                </defs>

                {/* Grid: top, zero line, bottom */}
                {[TIMELINE_PLOT_TOP, zeroY, TIMELINE_PLOT_TOP + plotHeight].map((y, index) => (
                  <line
                    key={y}
                    x1={TIMELINE_PLOT_LEFT}
                    x2={width - TIMELINE_PLOT_RIGHT}
                    y1={y}
                    y2={y}
                    stroke={index === 1 ? "#2c3643" : "#1d242d"}
                    strokeWidth="1"
                    strokeDasharray={index === 1 ? undefined : "2 4"}
                  />
                ))}

                {/* Y-axis labels (symmetric scale; top is incoming, bottom is outgoing) */}
                <text
                  x={TIMELINE_PLOT_LEFT - 8}
                  y={TIMELINE_PLOT_TOP + 3.5}
                  textAnchor="end"
                  fill="var(--color-mint)"
                  fillOpacity={0.85}
                  className="font-mono text-[10px] tabular-nums"
                >
                  {formatTimelineMetricValue(scaleMax, metric)}
                </text>
                <text
                  x={TIMELINE_PLOT_LEFT - 8}
                  y={zeroY + 3.5}
                  textAnchor="end"
                  fill="var(--color-cream-faint)"
                  className="font-mono text-[10px] tabular-nums"
                >
                  0
                </text>
                <text
                  x={TIMELINE_PLOT_LEFT - 8}
                  y={TIMELINE_PLOT_TOP + plotHeight + 3.5}
                  textAnchor="end"
                  fill="var(--color-coral)"
                  fillOpacity={0.85}
                  className="font-mono text-[10px] tabular-nums"
                >
                  {formatTimelineMetricValue(scaleMax, metric)}
                </text>

                {activeIndex !== null ? (
                  <rect
                    x={TIMELINE_PLOT_LEFT + activeIndex * slotWidth}
                    y={TIMELINE_PLOT_TOP}
                    width={slotWidth}
                    height={plotHeight}
                    fill="#f6f1e7"
                    fillOpacity={0.045}
                  />
                ) : null}

                {buckets.map((bucket) => {
                  const incomingValue =
                    metric === "bytes" ? bucket.incomingBytes : bucket.incomingPackets;
                  const outgoingValue =
                    metric === "bytes" ? bucket.outgoingBytes : bucket.outgoingPackets;
                  const x =
                    TIMELINE_PLOT_LEFT + bucket.index * slotWidth + (slotWidth - barWidth) / 2;
                  const incomingHeight = timelineBarHeight(incomingValue, scaleMax, halfHeight);
                  const outgoingHeight = timelineBarHeight(outgoingValue, scaleMax, halfHeight);
                  const barOpacity = activeIndex === null || activeIndex === bucket.index ? 1 : 0.5;
                  return (
                    <g key={bucket.index} opacity={barOpacity}>
                      {incomingHeight > 0 ? (
                        <path
                          d={timelineBarPath(
                            x,
                            zeroY - incomingHeight,
                            barWidth,
                            incomingHeight,
                            true,
                          )}
                          fill={`url(#${incomingGradientId})`}
                        />
                      ) : null}
                      {outgoingHeight > 0 ? (
                        <path
                          d={timelineBarPath(x, zeroY, barWidth, outgoingHeight, false)}
                          fill={`url(#${outgoingGradientId})`}
                        />
                      ) : null}
                    </g>
                  );
                })}

                {/* X-axis time labels */}
                {tickIndices.length > 0
                  ? tickIndices.map((index, position) => {
                      const bucket = buckets[index];
                      if (!bucket) return null;
                      const first = position === 0;
                      const last = position === tickIndices.length - 1;
                      const x = timelineTickX(
                        index,
                        position,
                        tickIndices.length,
                        width,
                        slotWidth,
                      );
                      return (
                        <text
                          key={index}
                          x={x}
                          y={TIMELINE_CHART_HEIGHT - 7}
                          textAnchor={first ? "start" : last ? "end" : "middle"}
                          fill="var(--color-cream-faint)"
                          className="font-mono text-[10px] tabular-nums"
                        >
                          {timelineTickLabel(bucket.start, timeline.bucketMs)}
                        </text>
                      );
                    })
                  : null}
              </svg>

              {activeBucket ? (
                <TimelineTooltip
                  bucket={activeBucket}
                  centerX={TIMELINE_PLOT_LEFT + (activeBucket.index + 0.5) * slotWidth}
                  containerWidth={width}
                />
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function TimelineTooltip({
  bucket,
  centerX,
  containerWidth,
}: {
  bucket: TimelineBucket;
  centerX: number;
  containerWidth: number;
}) {
  const left = timelineTooltipLeft(centerX, containerWidth);
  return (
    <div
      role="presentation"
      className="pointer-events-none absolute z-20 rounded-md border border-line-strong bg-surface-3 px-2.5 py-2 shadow-pop"
      style={{ left, top: 2, width: TIMELINE_TOOLTIP_WIDTH }}
    >
      <p className="font-mono text-[10px] tabular-nums text-cream-faint">
        {formatClock(bucket.start)} – {formatClock(bucket.end)}
      </p>
      <div className="mt-1.5 space-y-1 font-mono text-[10.5px] tabular-nums">
        <div className="flex items-center gap-1.5">
          <DirectionSwatch direction="incoming" />
          <span className="text-cream-dim">{TRAFFIC_LABEL.incoming}</span>
          <span className="ml-auto text-cream">{formatBytes(bucket.incomingBytes)}</span>
          <span className="w-[50px] text-right text-cream-faint">
            {formatCount(bucket.incomingPackets)} pkts
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <DirectionSwatch direction="outgoing" />
          <span className="text-cream-dim">{TRAFFIC_LABEL.outgoing}</span>
          <span className="ml-auto text-cream">{formatBytes(bucket.outgoingBytes)}</span>
          <span className="w-[50px] text-right text-cream-faint">
            {formatCount(bucket.outgoingPackets)} pkts
          </span>
        </div>
      </div>
    </div>
  );
}
