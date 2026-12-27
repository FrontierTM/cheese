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
  "inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-micro font-medium leading-none";

export function ModeBadge({ mode, className }: { mode: AccountMode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-caption leading-none text-cream-faint",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full",
          mode === "microsoft" ? "bg-sky-400" : "bg-cream-faint",
        )}
      />
      {modeLabel(mode)}
    </span>
  );
}

export function StateChip({ state, className }: { state: ProtocolState; className?: string }) {
  const meta = STATE_META[state];
  return (
    <span className={cn(CHIP_BASE, meta.chip, className)}>
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", meta.dot)} />
      {stateLabel(state)}
    </span>
  );
}

export function DirectionIcon({
  direction,
  className,
}: {
  direction: PacketDirection;
  className?: string;
}) {
  const Icon = direction === "incoming" ? ArrowDown : ArrowUp;
  return <Icon className={className} strokeWidth={2.25} aria-hidden="true" />;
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
    <span
      className={cn(
        "inline-flex items-center gap-1 text-caption font-medium",
        meta.text,
        className,
      )}
    >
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
      className={cn(
        "inline-flex items-center gap-1 text-caption font-medium text-cheese-soft",
        className,
      )}
    >
      <Icon className="size-3" aria-hidden="true" />
      {provenanceBadgeLabel(provenance)}
    </span>
  );
}

/** Compact row label for packets Cheese generated or rewrote; nothing for relayed packets. */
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
        "inline-flex h-4 shrink-0 items-center rounded bg-cheese/10 px-1 font-mono text-micro font-medium leading-none text-cheese-soft",
        className,
      )}
    >
      {provenance.kind === "proxy_generated" ? "generated" : "rewritten"}
    </span>
  );
}
