import { useState } from "react";
import type { SizeBucketStat, SizePercentiles } from "@/renderer/lib/stats";
import { formatBytes, formatCount, formatPercent } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { DirectionSwatch, type SegmentedOption, SegmentedRadio, STATS_CARD } from "./StatsUi";

const BAR_AREA_HEIGHT = 128;

type SizeMetric = "packets" | "bytes";

const METRIC_OPTIONS: readonly SegmentedOption<SizeMetric>[] = [
  { value: "packets", label: "Packets" },
  { value: "bytes", label: "Bytes" },
];

interface SizeHistogramProps {
  buckets: readonly SizeBucketStat[];
  percentiles: SizePercentiles;
  totalPackets: number;
  totalBytes: number;
}

/**
 * Vertical stacked histogram of payload size buckets (incoming mint at the
 * base, outgoing coral on top) with a readout line and size percentiles.
 */
export function SizeHistogram({
  buckets,
  percentiles,
  totalPackets,
  totalBytes,
}: SizeHistogramProps) {
  const [metric, setMetric] = useState<SizeMetric>("packets");
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [pinnedIndex, setPinnedIndex] = useState<number | null>(null);

  const activeIndex = hoverIndex ?? pinnedIndex;
  const activeBucket = activeIndex !== null ? (buckets[activeIndex] ?? null) : null;
  const maxValue = buckets.reduce(
    (max, bucket) => Math.max(max, metric === "packets" ? bucket.packets : bucket.bytes),
    0,
  );
  const scale = maxValue > 0 ? maxValue : 1;

  return (
    <section
      aria-label="Packet size distribution"
      className={cn(STATS_CARD, "flex flex-col overflow-hidden")}
    >
      <header className="flex items-start justify-between gap-3 border-b border-line/70 px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-cream">
            Packet size distribution
          </h3>
          <p className="mt-0.5 text-[11.5px] leading-snug text-cream-faint">
            Payload size buckets, stacked by direction
          </p>
        </div>
        <SegmentedRadio
          label="Size histogram metric"
          value={metric}
          options={METRIC_OPTIONS}
          onChange={setMetric}
        />
      </header>

      <div className="flex flex-1 flex-col px-4 pb-3 pt-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-cream-dim">
          <span className="inline-flex items-center gap-1.5">
            <DirectionSwatch direction="incoming" />
            Server → Client
          </span>
          <span className="inline-flex items-center gap-1.5">
            <DirectionSwatch direction="outgoing" />
            Client → Server
          </span>
        </div>

        <div
          className="mt-2.5 flex h-[132px] items-end gap-1.5 border-b border-line"
          onPointerLeave={() => setHoverIndex(null)}
        >
          {buckets.map((bucket, index) => {
            const incomingValue =
              metric === "packets" ? bucket.incomingPackets : bucket.incomingBytes;
            const outgoingValue =
              metric === "packets" ? bucket.outgoingPackets : bucket.outgoingBytes;
            const incomingHeight =
              incomingValue > 0 ? Math.max(2, (incomingValue / scale) * BAR_AREA_HEIGHT) : 0;
            const outgoingHeight =
              outgoingValue > 0 ? Math.max(2, (outgoingValue / scale) * BAR_AREA_HEIGHT) : 0;
            const active = activeIndex === index;
            const pinned = pinnedIndex === index;
            return (
              <button
                key={bucket.id}
                type="button"
                aria-pressed={pinned}
                aria-label={`${bucket.label}: ${formatCount(bucket.packets)} packets (${formatPercent(bucket.packets, totalPackets)}), ${formatBytes(bucket.bytes)} (${formatPercent(bucket.bytes, totalBytes)}); ${formatCount(bucket.incomingPackets)} from server to client, ${formatCount(bucket.outgoingPackets)} from client to server. Click to keep these details.`}
                title={`${bucket.label} · click to keep these details`}
                onClick={() => setPinnedIndex((current) => (current === index ? null : index))}
                onPointerEnter={() => setHoverIndex(index)}
                onFocus={() => setHoverIndex(index)}
                onBlur={() => setHoverIndex((current) => (current === index ? null : current))}
                className={cn(
                  "flex h-full min-w-0 flex-1 cursor-pointer flex-col justify-end gap-[2px] rounded-t-sm p-0 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cheese/50",
                  active && "bg-white/[0.035]",
                  pinned && "bg-cheese/[0.07]",
                )}
              >
                {outgoingHeight > 0 ? (
                  <div
                    className={cn(
                      "w-full rounded-t-[3px] bg-coral/80 transition-colors",
                      active && "bg-coral",
                    )}
                    style={{ height: outgoingHeight }}
                  />
                ) : null}
                {incomingHeight > 0 ? (
                  <div
                    className={cn(
                      "w-full bg-mint/80 transition-colors",
                      outgoingHeight === 0 && "rounded-t-[3px]",
                      active && "bg-mint",
                    )}
                    style={{ height: incomingHeight }}
                  />
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="mt-1.5 flex gap-1.5" aria-hidden="true">
          {buckets.map((bucket, index) => (
            <span
              key={bucket.id}
              className={cn(
                "min-w-0 flex-1 whitespace-nowrap text-center font-mono text-[9.5px] tabular-nums transition-colors",
                activeIndex === index ? "text-cream" : "text-cream-faint",
              )}
            >
              {bucket.shortLabel}
            </span>
          ))}
        </div>

        <p className="mt-2.5 min-h-[30px] text-[11px] leading-snug tabular-nums text-cream-faint">
          {activeBucket ? (
            <span className="font-mono text-cream-dim">
              <span className="font-sans font-medium text-cream">{activeBucket.label}</span>
              {" · "}
              {formatCount(activeBucket.packets)} pkts (
              {formatPercent(activeBucket.packets, totalPackets)}){" · "}
              {formatBytes(activeBucket.bytes)} ({formatPercent(activeBucket.bytes, totalBytes)})
              {" · "}
              <span className="text-mint">↓ {formatCount(activeBucket.incomingPackets)}</span>{" "}
              <span className="text-coral">↑ {formatCount(activeBucket.outgoingPackets)}</span>
            </span>
          ) : (
            "Hover or focus a bar for bucket details · click to pin a bucket."
          )}
        </p>
      </div>

      <dl className="grid grid-cols-3 divide-x divide-line/70 border-t border-line/70 bg-surface-2/30">
        <PercentileCell label="Median" value={formatBytes(percentiles.p50)} />
        <PercentileCell label="p90" value={formatBytes(percentiles.p90)} />
        <PercentileCell label="p99" value={formatBytes(percentiles.p99)} />
      </dl>
    </section>
  );
}

function PercentileCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 px-3.5 py-2">
      <dt className="font-mono text-[9.5px] font-medium uppercase tracking-[0.14em] text-cream-faint">
        {label}
      </dt>
      <dd className="truncate font-mono text-[11.5px] tabular-nums text-cream">{value}</dd>
    </div>
  );
}
