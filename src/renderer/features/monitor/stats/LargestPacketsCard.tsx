import type { PacketSummary } from "@shared/contracts/models";
import { ArrowUpRight } from "lucide-react";
import { DirectionIcon, StateChip } from "@/renderer/components/ui/feedback/Badges";
import { DIRECTION_META } from "@/renderer/lib/packets/protocol";
import { formatBytes, formatClock, formatPacketId } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { STATS_CARD } from "./StatsUi";

interface LargestPacketsCardProps {
  packets: readonly PacketSummary[];
  onOpen: (packet: PacketSummary) => void;
}

/** Top payloads in scope; each row jumps straight to that packet in Monitor. */
export function LargestPacketsCard({ packets, onOpen }: LargestPacketsCardProps) {
  return (
    <section
      aria-label="Largest packets"
      className={cn(STATS_CARD, "flex flex-col overflow-hidden")}
    >
      <header className="border-b border-line px-4 py-3">
        <h3 className="text-title font-semibold text-cream">Largest packets</h3>
        <p className="mt-0.5 font-minecraft text-label leading-snug text-cream-faint">
          Biggest single payloads in this scope · click to open in Monitor
        </p>
      </header>

      <ul className="flex flex-1 flex-col gap-0.5 p-2">
        {packets.map((packet, index) => {
          const meta = DIRECTION_META[packet.direction];
          return (
            <li key={packet.id} className="flex">
              <button
                type="button"
                onClick={() => onOpen(packet)}
                title={`Open ${packet.name} (#${packet.id}) in Monitor`}
                className="group flex w-full min-w-0 items-center gap-2.5 rounded-md px-2 py-2 text-left outline-none transition-colors hover:bg-white/[0.04] focus-visible:ring-2 focus-visible:ring-cheese/50"
              >
                <span
                  className={cn(
                    "w-4 shrink-0 text-right font-mono text-micro tabular-nums",
                    index === 0 ? "font-semibold text-cheese-soft" : "text-cream-faint",
                  )}
                  aria-hidden="true"
                >
                  {index + 1}
                </span>
                <DirectionIcon
                  direction={packet.direction}
                  className={cn("size-3.5 shrink-0", meta.text)}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-label font-medium text-cream">
                      {packet.name}
                    </span>
                    {packet.state !== "play" ? (
                      <StateChip state={packet.state} className="shrink-0" />
                    ) : null}
                  </span>
                  <span className="mt-0.5 flex items-center gap-1.5 font-mono text-micro tabular-nums text-cream-faint">
                    <span className={meta.text}>{formatPacketId(packet.packetId)}</span>
                    <span aria-hidden="true">·</span>
                    <span>#{packet.id}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatClock(packet.timestamp)}</span>
                    <span aria-hidden="true">·</span>
                    <span className={meta.text}>{meta.label}</span>
                  </span>
                </span>
                <span className="shrink-0 text-right font-mono text-label font-medium tabular-nums text-cream">
                  {formatBytes(packet.length)}
                </span>
                <ArrowUpRight
                  className="size-3.5 shrink-0 text-cream-faint opacity-0 transition-opacity group-hover:text-cheese-soft group-hover:opacity-100"
                  aria-hidden="true"
                />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
