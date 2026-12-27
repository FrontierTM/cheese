import type { PacketDirection } from "@shared/contracts/models";
import { CARD_SURFACE, CARD_TITLE_CLASS } from "@/renderer/components/ui/layout/Card";
import { cn } from "@/renderer/lib/ui/cn";

export {
  type SegmentedOption,
  SegmentedRadio,
} from "@/renderer/components/ui/forms/SegmentedControl";

/** Shared surface for every dashboard card. */
export const STATS_CARD = CARD_SURFACE;

/** Section and card heading. */
export const SECTION_TITLE = CARD_TITLE_CLASS;

export const TRAFFIC_LABEL: Record<PacketDirection, string> = {
  incoming: "Server → Client",
  outgoing: "Client → Server",
};

/** Small square swatch matching the incoming (mint) / outgoing (coral) chart colors. */
export function DirectionSwatch({
  direction,
  className,
}: {
  direction: PacketDirection;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-2 shrink-0 rounded-[2px]",
        direction === "incoming" ? "bg-mint" : "bg-coral",
        className,
      )}
    />
  );
}
