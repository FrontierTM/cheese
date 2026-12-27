import type {
  AccountMode,
  PacketDirection,
  PacketProvenance,
  ProtocolState,
} from "@shared/contracts/models";
import { describePacketProvenance, provenanceBadgeLabel } from "@shared/protocol/provenance";
import { ArrowDown, ArrowUp, PencilLine, Sparkles } from "lucide-react";
import { DIRECTION_META, STATE_META, stateLabel } from "@/renderer/lib/packets/protocol";
import { modeLabel } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";

const CHIP_BASE =
  "inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-[3px] text-[10px] font-medium leading-none";

export function ModeBadge({ mode, className }: { mode: AccountMode; className?: string }) {
  return (
    <span
      className={cn(
        CHIP_BASE,
        "gap-1 py-[2.5px] text-[9.5px] font-semibold tracking-[0.1em]",
        mode === "microsoft"
          ? "border-sky-400/25 bg-sky-400/10 text-sky-300"
          : "border-cream/15 bg-cream/[0.045] text-cream-dim",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1 rounded-full",
          mode === "microsoft" ? "bg-sky-300" : "bg-cream-faint",
        )}
      />
      {modeLabel(mode)}
    </span>
  );
}

export function StateChip({ state, className }: { state: ProtocolState; className?: string }) {
  const meta = STATE_META[state];
  return <span className={cn(CHIP_BASE, meta.chip, className)}>{stateLabel(state)}</span>;
}

export function DirectionIcon({
  direction,
  className,
}: {
  direction: PacketDirection;
  className?: string;
}) {
  const Icon = direction === "incoming" ? ArrowDown : ArrowUp;
  return <Icon className={className} strokeWidth={2.5} aria-hidden="true" />;
}

export function DirectionChip({
  direction,
  className,
}: {
  direction: PacketDirection;
  className?: string;
}) {
  const meta = DIRECTION_META[direction];
  return (
    <span className={cn(CHIP_BASE, meta.chip, className)}>
      <DirectionIcon direction={direction} className="size-3" />
      {meta.label}
    </span>
  );
}

/** Detail-header badge for packets Cheese generated or rewrote; nothing for relayed packets. */
export function PacketProvenanceChip({
  provenance,
  className,
}: {
  provenance: PacketProvenance;
  className?: string;
}) {
  if (provenance.kind === "relayed") return null;
  const Icon = provenance.kind === "proxy_generated" ? Sparkles : PencilLine;
  return (
    <span
      title={describePacketProvenance(provenance)}
      className={cn(CHIP_BASE, "border-cheese/30 bg-cheese/10 text-cheese-soft", className)}
    >
      <Icon className="size-3" aria-hidden="true" />
      {provenanceBadgeLabel(provenance)}
    </span>
  );
}

/** Compact row pill for packets Cheese generated or rewrote; nothing for relayed packets. */
export function PacketProvenancePill({
  provenance,
  className,
}: {
  provenance: PacketProvenance;
  className?: string;
}) {
  if (provenance.kind === "relayed") return null;
  return (
    <span
      title={describePacketProvenance(provenance)}
      className={cn(
        "inline-flex h-[17px] shrink-0 items-center rounded-[5px] border border-cheese/30 bg-cheese/10 px-1 font-mono text-[9px] font-medium leading-none text-cheese-soft",
        className,
      )}
    >
      {provenance.kind === "proxy_generated" ? "generated" : "rewritten"}
    </span>
  );
}
