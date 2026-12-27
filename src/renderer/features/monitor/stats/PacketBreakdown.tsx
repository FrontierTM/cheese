import type { PacketDirection } from "@shared/contracts/models";
import { ArrowDown, ArrowUp, ArrowUpDown, ArrowUpRight, ChevronDown } from "lucide-react";
import { useMemo, useState } from "react";
import { DirectionIcon, StateChip } from "@/renderer/components/ui/feedback/Badges";
import { DIRECTION_META, stateLabel } from "@/renderer/lib/packets/protocol";
import {
  DEFAULT_PACKET_GROUP_SORT,
  type DirectionStats,
  filterPacketGroups,
  type PacketGroupSort,
  type PacketGroupSortKey,
  type PacketGroupStat,
  sortPacketGroups,
} from "@/renderer/lib/stats";
import {
  formatBytes,
  formatCount,
  formatPacketId,
  formatPacketRate,
  formatPercent,
  formatRate,
  formatShare,
} from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { STATS_CARD, TRAFFIC_LABEL } from "./StatsUi";

const DEFAULT_VISIBLE_ROWS = 8;
const EXPANDED_MAX_HEIGHT = 336;

interface PacketBreakdownProps {
  incoming: DirectionStats;
  outgoing: DirectionStats;
  /** Case-insensitive packet filter (name, id, state, direction). */
  query: string;
  onInspect: (group: PacketGroupStat) => void;
}

/** SniffCraft-style Server → Client / Client → Server packet tables. */
export function PacketBreakdown({ incoming, outgoing, query, onInspect }: PacketBreakdownProps) {
  return (
    <div className="grid min-w-0 gap-3 xl:grid-cols-2">
      <DirectionPanel direction="incoming" stats={incoming} query={query} onInspect={onInspect} />
      <DirectionPanel direction="outgoing" stats={outgoing} query={query} onInspect={onInspect} />
    </div>
  );
}

interface DirectionPanelProps {
  direction: PacketDirection;
  stats: DirectionStats;
  query: string;
  onInspect: (group: PacketGroupStat) => void;
}

function DirectionPanel({ direction, stats, query, onInspect }: DirectionPanelProps) {
  const [sort, setSort] = useState<PacketGroupSort>(DEFAULT_PACKET_GROUP_SORT);
  const [expanded, setExpanded] = useState(false);

  const meta = DIRECTION_META[direction];
  const label = TRAFFIC_LABEL[direction];
  const filtered = useMemo(() => filterPacketGroups(stats.groups, query), [stats.groups, query]);
  const sorted = useMemo(() => sortPacketGroups(filtered, sort), [filtered, sort]);

  const trimmedQuery = query.trim();
  const canExpand = sorted.length > DEFAULT_VISIBLE_ROWS;
  const rows = expanded ? sorted : sorted.slice(0, DEFAULT_VISIBLE_ROWS);
  const scrollable = expanded && canExpand;

  const toggleSort = (key: PacketGroupSortKey) => {
    setSort((current) =>
      current.key === key
        ? { key, direction: current.direction === "desc" ? "asc" : "desc" }
        : { key, direction: key === "name" ? "asc" : "desc" },
    );
  };

  const emptyMessage =
    stats.groups.length === 0
      ? `No ${direction} packets in this scope.`
      : trimmedQuery
        ? `No packet types match “${trimmedQuery}”.`
        : "No packets to show.";

  return (
    <section
      aria-label={`${label} packet breakdown`}
      className={cn(STATS_CARD, "flex flex-col overflow-hidden")}
    >
      <header className="flex items-center gap-2.5 border-b border-line/70 px-4 py-3">
        <span
          className={cn(
            "inline-flex size-7 shrink-0 items-center justify-center rounded-md border",
            meta.tile,
          )}
          aria-hidden="true"
        >
          <DirectionIcon direction={direction} className="size-4" />
        </span>
        <div className="min-w-0">
          <h3 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-cream">
            {label}
          </h3>
          <p className="truncate text-[11px] text-cream-faint">
            {direction === "incoming"
              ? "Incoming · from the target server to your client"
              : "Outgoing · from your client to the target server"}
          </p>
        </div>
        <div className="ml-auto shrink-0 text-right font-mono text-[10px] leading-[1.55] tabular-nums text-cream-faint">
          <p>
            <span className={meta.text}>{formatShare(stats.packetsShare)}</span> of packets
          </p>
          <p>
            <span className={meta.text}>{formatShare(stats.bytesShare)}</span> of bandwidth
          </p>
        </div>
      </header>

      <div
        className={cn("min-h-0 min-w-0 flex-1 overflow-x-auto", scrollable && "overflow-y-auto")}
        style={scrollable ? { maxHeight: EXPANDED_MAX_HEIGHT } : undefined}
      >
        <table className="w-full min-w-[500px] table-fixed border-separate border-spacing-0 text-left">
          <caption className="sr-only">
            {label} packet counts and bandwidth with per-second averages; percentages are shares of
            this direction's totals.
          </caption>
          <colgroup>
            <col />
            <col className="w-[112px]" />
            <col className="w-[82px]" />
            <col className="w-[128px]" />
            <col className="w-[112px]" />
          </colgroup>
          <thead>
            <tr>
              <SortHeader label="Packet" sortKey="name" sort={sort} onSort={toggleSort} />
              <SortHeader
                label="Count"
                sortKey="count"
                sort={sort}
                onSort={toggleSort}
                align="right"
              />
              <RateHeader
                label="Count/s"
                title="Average packets per second over the capture window"
              />
              <SortHeader
                label="Bandwidth"
                sortKey="bytes"
                sort={sort}
                onSort={toggleSort}
                align="right"
              />
              <RateHeader
                label="Bandwidth/s"
                title="Average payload bandwidth per second over the capture window"
              />
            </tr>
          </thead>
          <tbody>
            <tr className="bg-surface-2/45">
              <th
                scope="row"
                className="border-b border-line/70 py-[7px] pl-4 pr-3 text-left text-[12.5px] font-semibold text-cream"
              >
                Total
              </th>
              <td className="border-b border-line/70 px-3 py-[7px] text-right font-mono text-[11px] tabular-nums">
                <span className="text-cream">{formatCount(stats.packets)}</span>{" "}
                <span className="text-cream-faint">
                  ({formatPercent(stats.packets, stats.packets)})
                </span>
              </td>
              <td className="border-b border-line/70 px-3 py-[7px] text-right font-mono text-[11px] tabular-nums text-cream-dim">
                {formatPacketRate(stats.avgPacketsPerSecond)}
              </td>
              <td className="border-b border-line/70 px-3 py-[7px] text-right font-mono text-[11px] tabular-nums">
                <span className="text-cream">{formatBytes(stats.bytes)}</span>{" "}
                <span className="text-cream-faint">
                  ({formatPercent(stats.bytes, stats.bytes)})
                </span>
              </td>
              <td className="border-b border-line/70 px-3 py-[7px] text-right font-mono text-[11px] tabular-nums text-cream-dim">
                {formatRate(stats.avgBytesPerSecond)}
              </td>
            </tr>

            {rows.map((group) => (
              <GroupRow
                key={group.key}
                group={group}
                direction={direction}
                directionTotalPackets={stats.packets}
                directionTotalBytes={stats.bytes}
                onInspect={onInspect}
              />
            ))}

            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-8 text-center text-[12px] leading-relaxed text-cream-dim"
                >
                  {emptyMessage}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="mt-auto flex items-center justify-between gap-2 border-t border-line/70 px-4 py-2 text-[11px] text-cream-faint">
        <span className="tabular-nums">
          Showing {formatCount(rows.length)} of {formatCount(sorted.length)} packet{" "}
          {sorted.length === 1 ? "type" : "types"}
        </span>
        {canExpand ? (
          <button
            type="button"
            onClick={() => setExpanded((current) => !current)}
            aria-expanded={expanded}
            className="inline-flex shrink-0 items-center gap-1 rounded-sm font-medium text-cream-dim outline-none transition-colors hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50"
          >
            {expanded ? "Collapse" : `Show all ${formatCount(sorted.length)}`}
            <ChevronDown
              className={cn("size-3.5 transition-transform", expanded && "rotate-180")}
              aria-hidden="true"
            />
          </button>
        ) : null}
      </div>
    </section>
  );
}

function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
  align = "left",
}: {
  label: string;
  sortKey: PacketGroupSortKey;
  sort: PacketGroupSort;
  onSort: (key: PacketGroupSortKey) => void;
  align?: "left" | "right";
}) {
  const active = sort.key === sortKey;
  const ariaSort = active ? (sort.direction === "asc" ? "ascending" : "descending") : "none";
  const Icon = active ? (sort.direction === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;

  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      className={cn(
        "sticky top-0 z-10 border-b border-line bg-surface-2 px-3 py-0 text-[10px] font-medium uppercase tracking-[0.14em]",
        align === "right" ? "text-right" : "pl-4 text-left",
      )}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        title={`Sort by ${label.toLowerCase()}`}
        className={cn(
          "inline-flex h-8 items-center gap-1 rounded-sm font-medium uppercase tracking-[0.14em] outline-none transition-colors hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50",
          active ? "text-cream" : "text-cream-faint",
        )}
      >
        {label}
        <Icon className={cn("size-3 shrink-0", !active && "opacity-60")} aria-hidden="true" />
      </button>
    </th>
  );
}

function RateHeader({ label, title }: { label: string; title: string }) {
  return (
    <th
      scope="col"
      title={title}
      className="sticky top-0 z-10 border-b border-line bg-surface-2 px-3 py-0 text-right text-[10px] font-medium uppercase tracking-[0.14em] text-cream-faint"
    >
      <span className="inline-flex h-8 items-center">{label}</span>
    </th>
  );
}

function GroupRow({
  group,
  direction,
  directionTotalPackets,
  directionTotalBytes,
  onInspect,
}: {
  group: PacketGroupStat;
  direction: PacketDirection;
  directionTotalPackets: number;
  directionTotalBytes: number;
  onInspect: (group: PacketGroupStat) => void;
}) {
  const meta = DIRECTION_META[direction];
  const countShare = formatPercent(group.count, directionTotalPackets);
  const bytesShare = formatPercent(group.bytes, directionTotalBytes);

  return (
    <tr
      onClick={() => onInspect(group)}
      className="cursor-pointer border-b border-line/60 transition-colors last:border-b-0 hover:bg-white/[0.035]"
    >
      <td className="max-w-0 px-0 py-0">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onInspect(group);
          }}
          aria-label={`Inspect ${group.name} in Monitor`}
          title={`${group.name} · ${stateLabel(group.state)} · ${formatPacketId(group.packetId)} · avg ${formatBytes(Math.round(group.avgBytes))} · max ${formatBytes(group.maxBytes)} — open in Monitor`}
          className="group flex h-full w-full min-w-0 items-center gap-2 py-[7px] pl-4 pr-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cheese/50"
        >
          <span className={cn("w-[38px] shrink-0 font-mono text-[11px] font-medium", meta.text)}>
            {formatPacketId(group.packetId)}
          </span>
          <span className="truncate text-[12.5px] font-medium text-cream">{group.name}</span>
          {group.state !== "play" ? <StateChip state={group.state} className="shrink-0" /> : null}
          <ArrowUpRight
            className="ml-auto size-3.5 shrink-0 text-cheese-soft opacity-0 transition-opacity group-hover:opacity-100"
            aria-hidden="true"
          />
        </button>
      </td>
      <td className="relative px-3 py-[7px] text-right font-mono text-[11px] tabular-nums">
        <ShareBar share={group.packetsShare} direction={direction} />
        <span className="relative text-cream">{formatCount(group.count)}</span>{" "}
        <span className="relative text-cream-faint">({countShare})</span>
      </td>
      <td className="px-3 py-[7px] text-right font-mono text-[11px] tabular-nums text-cream-dim">
        {formatPacketRate(group.avgPacketsPerSecond)}
      </td>
      <td className="relative px-3 py-[7px] text-right font-mono text-[11px] tabular-nums">
        <ShareBar share={group.bytesShare} direction={direction} />
        <span className="relative text-cream">{formatBytes(group.bytes)}</span>{" "}
        <span className="relative text-cream-faint">({bytesShare})</span>
      </td>
      <td className="px-3 py-[7px] text-right font-mono text-[11px] tabular-nums text-cream-dim">
        {formatRate(group.avgBytesPerSecond)}
      </td>
    </tr>
  );
}

/** Faint proportional bar behind a cell value, sharing the direction color. */
function ShareBar({ share, direction }: { share: number; direction: PacketDirection }) {
  const clamped = Math.max(0, Math.min(1, share));
  if (clamped <= 0) return null;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-y-[5px] right-2 rounded-l-[3px]",
        direction === "incoming" ? "bg-mint/10" : "bg-coral/10",
      )}
      style={{ width: `${clamped * 100}%` }}
    />
  );
}
