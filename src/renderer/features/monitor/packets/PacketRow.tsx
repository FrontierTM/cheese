import type {
  ContentView,
  PacketSearchResult,
  PacketSummary,
  PacketValidation,
} from "@shared/contracts/models";
import { EyeOff } from "lucide-react";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import {
  DirectionIcon,
  PacketProvenancePill,
  StateChip,
} from "@/renderer/components/ui/feedback/Badges";
import { filterColorMeta } from "@/renderer/lib/filters/filtersUi";
import { DIRECTION_META } from "@/renderer/lib/packets/protocol";
import { formatBytes, formatClock, formatPacketId } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { LIST_GRID, ROW_ID_PREFIX, type RowHighlight } from "./packetListModel";

const VIEW_BADGES: Record<ContentView, { label: string; title: string; className: string }> = {
  strings: {
    label: "Aa",
    title: "Strings",
    className: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
  },
  json: {
    label: "{ }",
    title: "JSON",
    className: "border-sky-400/30 bg-sky-400/10 text-sky-300",
  },
  hex: {
    label: "0x",
    title: "Hex",
    className: "border-amber-400/30 bg-amber-400/10 text-amber-300",
  },
};

function MatchBadge({ view, count }: { view: ContentView; count: number }) {
  const meta = VIEW_BADGES[view];
  const title = `${count} ${count === 1 ? "match" : "matches"} in ${meta.title}`;
  return (
    <span
      role="img"
      aria-label={title}
      title={title}
      className={cn(
        "inline-flex h-[17px] shrink-0 items-center gap-0.5 rounded-[4px] border px-1 font-mono text-[9.5px] font-medium leading-none tabular-nums",
        meta.className,
      )}
    >
      <span aria-hidden="true">{meta.label}</span>
      {count > 1 ? <span aria-hidden="true">{count > 99 ? "99+" : count}</span> : null}
    </span>
  );
}

export function PacketRow({
  packet,
  preview,
  selected,
  fresh,
  highlight,
  contentResult,
  validation,
  onSelect,
  onHideType,
}: {
  packet: PacketSummary;
  preview?: string;
  selected: boolean;
  fresh: boolean;
  highlight?: RowHighlight;
  contentResult?: PacketSearchResult;
  validation?: PacketValidation;
  onSelect: (id: number) => void;
  onHideType: (packet: PacketSummary) => void;
}) {
  const direction = DIRECTION_META[packet.direction];
  const highlightMeta = highlight ? filterColorMeta(highlight.color) : null;
  const invalid = packet.validity === "invalid" || validation?.validity === "invalid";
  const invalidDiagnostic =
    validation?.diagnostic ?? packet.diagnostic ?? "Packet could not be decoded.";
  const rowTitle =
    [
      highlight ? `Highlighted by: ${highlight.names.join(", ")}` : null,
      invalid ? `Invalid packet: ${invalidDiagnostic}` : null,
    ]
      .filter(Boolean)
      .join(" · ") || undefined;

  return (
    <div
      id={`${ROW_ID_PREFIX}${packet.id}`}
      role="option"
      aria-selected={selected}
      tabIndex={-1}
      title={rowTitle}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onSelect(packet.id)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(packet.id);
        }
      }}
      className={cn(
        LIST_GRID,
        "group relative isolate h-full w-full cursor-default select-none border-b border-line/60 transition-colors",
        selected
          ? "bg-surface-3/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]"
          : highlightMeta
            ? cn(highlightMeta.wash, "hover:bg-white/[0.05]")
            : "hover:bg-white/[0.035]",
        fresh && "packet-row-fresh",
      )}
    >
      {fresh ? (
        <span
          aria-hidden="true"
          className="packet-fresh-flash pointer-events-none absolute inset-0 -z-10"
        />
      ) : null}

      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-y-0 left-0 w-[3px] transition-opacity",
          selected ? "bg-cheese" : cn(direction.rail, "opacity-70 group-hover:opacity-100"),
        )}
      />
      {highlightMeta ? (
        <span
          aria-hidden="true"
          className={cn(
            "absolute inset-y-[7px] right-0 w-[3px] rounded-l-full",
            highlightMeta.rail,
          )}
        />
      ) : null}

      <span className="pr-2 text-right font-mono text-[11px] tabular-nums text-cream-faint">
        {packet.id}
      </span>

      <span className="flex min-w-0 flex-col justify-center gap-0.5 overflow-hidden pl-1.5">
        <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
          <span
            className={cn(
              "inline-flex size-5 shrink-0 items-center justify-center rounded-md border",
              direction.tile,
            )}
          >
            <DirectionIcon direction={packet.direction} className="size-3" />
          </span>
          <span className={cn("shrink-0 font-mono text-[11px] font-medium", direction.text)}>
            {formatPacketId(packet.packetId)}
          </span>
          <span className="truncate text-[13px] font-medium text-cream" title={packet.name}>
            {packet.name}
          </span>
          <PacketProvenancePill provenance={packet.provenance} />
          {packet.metadataOnly ? (
            <span
              title="Metadata-only capture: payload not retained"
              className="inline-flex h-[17px] shrink-0 items-center rounded-[4px] border border-amber-400/30 bg-amber-400/10 px-1 font-mono text-[9px] font-medium leading-none text-amber-200"
            >
              metadata
            </span>
          ) : null}
          {invalid ? (
            <span
              title={invalidDiagnostic}
              className="inline-flex h-[17px] shrink-0 items-center rounded-[4px] border border-rose-400/35 bg-rose-500/10 px-1 font-mono text-[9px] font-medium leading-none text-rose-300"
            >
              invalid
            </span>
          ) : null}
          {packet.codec ? (
            <span
              title={
                packet.codec.status === "error"
                  ? `${packet.codec.label}: ${packet.codec.error ?? "decode failed"}`
                  : `Decoded payload · ${packet.codec.label}`
              }
              className={cn(
                "inline-flex h-[17px] shrink-0 items-center rounded-[4px] border px-1 font-mono text-[9px] font-medium leading-none",
                packet.codec.status === "ok"
                  ? "border-sky-400/30 bg-sky-400/10 text-sky-300"
                  : "border-amber-400/30 bg-amber-400/10 text-amber-200",
              )}
            >
              {packet.codec.status === "ok" ? "{}" : "!"}
            </span>
          ) : null}
          {packet.state !== "play" ? <StateChip state={packet.state} className="ml-0.5" /> : null}
          {contentResult && contentResult.views.length > 0 ? (
            <span className="ml-0.5 flex shrink-0 items-center gap-1">
              {contentResult.views.map((view) => (
                <MatchBadge key={view} view={view} count={contentResult.counts[view]} />
              ))}
            </span>
          ) : null}
        </span>
        {preview ? (
          <span
            className={cn(
              "block truncate pl-[30px] font-mono text-[10.5px] leading-[13px]",
              selected ? "text-cream-dim" : "text-cream-faint/90",
            )}
            title={preview}
          >
            {preview}
          </span>
        ) : null}
      </span>

      <span className="text-right font-mono text-[11px] tabular-nums text-cream-dim">
        {formatBytes(packet.length)}
      </span>
      <span className="pr-1 text-right font-mono text-[11px] tabular-nums text-cream-dim">
        {formatClock(packet.timestamp)}
      </span>
      <span className="flex items-center justify-center">
        <IconButton
          label={`Hide ${packet.name} packets`}
          title={`Hide all ${packet.name} packets (${packet.state} · ${packet.direction}) — view-only`}
          size="xs"
          tabIndex={-1}
          icon={<EyeOff className="size-3.5" aria-hidden="true" />}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onHideType(packet);
          }}
          className="opacity-0 transition-opacity group-hover:opacity-100 hover:bg-sky-400/10 hover:text-sky-300 focus-visible:opacity-100"
        />
      </span>
    </div>
  );
}
