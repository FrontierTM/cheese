import { ArrowDown, ArrowUp, ArrowUpRight, Gauge, HardDrive, Layers, Ruler } from "lucide-react";
import type { ReactNode } from "react";
import type { CaptureStats } from "@/renderer/lib/stats";
import {
  formatBytes,
  formatCount,
  formatDuration,
  formatPercent,
  formatRate,
} from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { STATS_CARD } from "./StatsUi";

interface KpiCardsProps {
  stats: CaptureStats;
  onOpenPacketId: (packetId: number) => void;
}

/** Four headline cards: packets, bandwidth, throughput, and packet size. */
export function KpiCards({ stats, onOpenPacketId }: KpiCardsProps) {
  const { incoming, outgoing } = stats;
  const largest = stats.largestPacket;
  const groupCount = incoming.groups.length + outgoing.groups.length;

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <KpiCard icon={<Layers className="size-3.5" aria-hidden="true" />} label="Packets">
        <KpiValue>{formatCount(stats.totalPackets)}</KpiValue>
        <SplitBar
          incomingShare={incoming.packetsShare}
          label={`Incoming ${formatPercent(incoming.packets, stats.totalPackets)} of packets, outgoing ${formatPercent(outgoing.packets, stats.totalPackets)}`}
        />
        <div className="mt-2.5 space-y-1">
          <DirectionRow
            direction="incoming"
            value={formatCount(incoming.packets)}
            share={formatPercent(incoming.packets, stats.totalPackets)}
          />
          <DirectionRow
            direction="outgoing"
            value={formatCount(outgoing.packets)}
            share={formatPercent(outgoing.packets, stats.totalPackets)}
          />
        </div>
        <KpiNote>
          {formatCount(groupCount)} packet {groupCount === 1 ? "type" : "types"} ·{" "}
          {formatCount(stats.sessions.length)}{" "}
          {stats.sessions.length === 1 ? "session" : "sessions"}
        </KpiNote>
      </KpiCard>

      <KpiCard icon={<HardDrive className="size-3.5" aria-hidden="true" />} label="Bandwidth">
        <KpiValue>{formatBytes(stats.totalBytes)}</KpiValue>
        <SplitBar
          incomingShare={incoming.bytesShare}
          label={`Incoming ${formatPercent(incoming.bytes, stats.totalBytes)} of bandwidth, outgoing ${formatPercent(outgoing.bytes, stats.totalBytes)}`}
        />
        <div className="mt-2.5 space-y-1">
          <DirectionRow
            direction="incoming"
            value={formatBytes(incoming.bytes)}
            share={formatPercent(incoming.bytes, stats.totalBytes)}
          />
          <DirectionRow
            direction="outgoing"
            value={formatBytes(outgoing.bytes)}
            share={formatPercent(outgoing.bytes, stats.totalBytes)}
          />
        </div>
        <KpiNote>Uncompressed payload bytes</KpiNote>
      </KpiCard>

      <KpiCard icon={<Gauge className="size-3.5" aria-hidden="true" />} label="Throughput">
        <KpiValue>{formatRate(stats.avgBytesPerSecond)}</KpiValue>
        <div className="mt-3 space-y-1">
          <DirectionRow
            direction="incoming"
            value={formatRate(incoming.avgBytesPerSecond)}
            share="avg"
          />
          <DirectionRow
            direction="outgoing"
            value={formatRate(outgoing.avgBytesPerSecond)}
            share="avg"
          />
        </div>
        <KpiNote>
          {stats.avgPacketsPerSecond.toFixed(1)} packets/s · {formatDuration(stats.rateWindowMs)}{" "}
          window
        </KpiNote>
      </KpiCard>

      <KpiCard icon={<Ruler className="size-3.5" aria-hidden="true" />} label="Packet size">
        <KpiValue>{formatBytes(Math.round(stats.avgPacketBytes))}</KpiValue>
        <div className="mt-3 space-y-1">
          <DetailRow label="Median" value={formatBytes(stats.sizePercentiles.p50)} />
          <DetailRow label="90th percentile" value={formatBytes(stats.sizePercentiles.p90)} />
        </div>
        {largest ? (
          <button
            type="button"
            onClick={() => onOpenPacketId(largest.id)}
            title={`Open largest packet ${largest.name} in Monitor`}
            className="group mt-2.5 flex h-8 w-full min-w-0 items-center gap-2 rounded-md border border-line bg-surface-2/50 px-2 text-left outline-none transition-colors hover:border-line-strong hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-cheese/50"
          >
            <span className="shrink-0 font-mono text-[9.5px] font-medium uppercase tracking-[0.14em] text-cream-faint">
              Largest
            </span>
            <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-cream">
              {largest.name}
            </span>
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-cream-dim">
              {formatBytes(largest.length)}
            </span>
            <ArrowUpRight
              className="size-3.5 shrink-0 text-cream-faint transition-colors group-hover:text-cheese-soft"
              aria-hidden="true"
            />
          </button>
        ) : null}
      </KpiCard>
    </div>
  );
}

function KpiCard({
  icon,
  label,
  children,
}: {
  icon: ReactNode;
  label: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={label} className={cn(STATS_CARD, "flex flex-col p-5")}>
      <div className="flex items-center gap-2">
        <span
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-cheese/25 bg-cheese/[0.1] text-cheese-soft"
          aria-hidden="true"
        >
          {icon}
        </span>
        <h3 className="text-[11.5px] font-semibold uppercase tracking-[0.12em] text-cream-dim">
          {label}
        </h3>
      </div>
      {children}
    </section>
  );
}

function KpiValue({ children }: { children: ReactNode }) {
  return (
    <p className="mt-3 text-[28px] font-semibold leading-none tracking-[-0.025em] text-cream tabular-nums">
      {children}
    </p>
  );
}

function SplitBar({ incomingShare, label }: { incomingShare: number; label: string }) {
  const incoming = Math.max(0, Math.min(1, incomingShare));
  return (
    <div
      role="img"
      aria-label={label}
      className="mt-3 flex h-1.5 w-full gap-px overflow-hidden rounded-full bg-surface-2"
    >
      {incoming > 0 ? (
        <span className="h-full rounded-l-full bg-mint" style={{ width: `${incoming * 100}%` }} />
      ) : null}
      {incoming < 1 ? <span className="h-full flex-1 rounded-r-full bg-coral" /> : null}
    </div>
  );
}

function DirectionRow({
  direction,
  value,
  share,
}: {
  direction: "incoming" | "outgoing";
  value: string;
  share: string;
}) {
  const Icon = direction === "incoming" ? ArrowDown : ArrowUp;
  return (
    <div className="flex items-center gap-1.5 text-[11.5px]">
      <Icon
        className={cn("size-3 shrink-0", direction === "incoming" ? "text-mint" : "text-coral")}
        strokeWidth={2.5}
        aria-hidden="true"
      />
      <span className="text-cream-dim">{direction === "incoming" ? "Incoming" : "Outgoing"}</span>
      <span className="ml-auto font-mono text-[11px] tabular-nums text-cream">{value}</span>
      <span className="w-[62px] shrink-0 text-right font-mono text-[10.5px] tabular-nums text-cream-faint">
        {share}
      </span>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-1.5 text-[11.5px]">
      <span className="text-cream-dim">{label}</span>
      <span className="ml-auto font-mono text-[11px] tabular-nums text-cream">{value}</span>
      <span className="w-[62px] shrink-0" aria-hidden="true" />
    </div>
  );
}

function KpiNote({ children }: { children: ReactNode }) {
  return <p className="mt-auto pt-2.5 font-mono text-[10px] text-cream-faint">{children}</p>;
}
