import type { InterceptQueueItem } from "@shared/intercept";
import { DirectionIcon, StateChip } from "@/renderer/components/ui/feedback/Badges";
import { DIRECTION_META } from "@/renderer/lib/packets/protocol";
import { formatBytes, formatClock, formatPacketId } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { INTERCEPT_ROW_ID_PREFIX, LIST_GRID } from "./packetListModel";

const TAG =
  "inline-flex h-4 shrink-0 items-center rounded px-1 font-mono text-micro font-medium leading-none";

export interface InterceptRowProps {
  item: InterceptQueueItem;
  selected: boolean;
  onSelect: (id: string) => void;
}

/**
 * Held intercept packet in the Monitor list. Paused and queued rows use amber
 * tones to stand apart from captured packets; the paused head opens the JSON
 * editor and Resume/Drop actions in the detail panel.
 */
export function InterceptRow({ item, selected, onSelect }: InterceptRowProps) {
  const paused = item.status === "paused";
  const direction = DIRECTION_META[item.direction];
  const select = () => onSelect(item.id);

  return (
    <div
      id={`${INTERCEPT_ROW_ID_PREFIX}${item.id}`}
      role="option"
      aria-selected={selected}
      tabIndex={-1}
      title={
        paused
          ? "Paused packet — open to edit its JSON and resume or drop it"
          : "Queued behind the paused packet"
      }
      onMouseDown={(event) => event.preventDefault()}
      onClick={select}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          select();
        }
      }}
      className={cn(
        LIST_GRID,
        "group relative isolate h-full w-full cursor-pointer select-none border-b border-line transition-colors",
        selected
          ? paused
            ? "bg-amber-400/[0.16]"
            : "bg-amber-400/[0.10]"
          : paused
            ? "bg-amber-400/[0.07] hover:bg-amber-400/[0.11]"
            : "bg-amber-400/[0.025] hover:bg-amber-400/[0.06]",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-y-0 left-0 w-0.5",
          selected ? "bg-amber-300" : paused ? "bg-amber-400/80" : "bg-amber-400/35",
        )}
      />

      <span
        aria-hidden="true"
        className={cn(
          "pr-2 text-right font-mono text-caption",
          paused ? "text-amber-300" : "text-cream-faint",
        )}
      >
        —
      </span>

      <span className="flex min-w-0 flex-col justify-center gap-0.5 overflow-hidden pl-2">
        <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
          <DirectionIcon
            direction={item.direction}
            className={cn("size-3.5 shrink-0", direction.text)}
          />
          <span className={cn("shrink-0 font-mono text-caption font-medium", direction.text)}>
            {formatPacketId(item.packetId)}
          </span>
          <span
            className={cn(
              "truncate text-body font-medium",
              paused ? "text-amber-50" : "text-cream-dim",
            )}
            title={item.name}
          >
            {item.name}
          </span>
          <span
            className={cn(
              TAG,
              paused
                ? "bg-amber-400/15 text-amber-100"
                : "border border-line-strong bg-surface-3 text-cream-faint",
            )}
          >
            {paused ? "Paused" : "Queued"}
          </span>
          {item.state !== "play" ? <StateChip state={item.state} /> : null}
        </span>
        <span
          className={cn(
            "block truncate pl-5 font-mono text-micro leading-[13px]",
            paused ? "text-amber-200/80" : "text-cream-faint",
          )}
        >
          {paused ? "Click to edit JSON · Resume or Drop" : "Waiting behind paused packet"}
        </span>
      </span>

      <span className="text-right font-mono text-caption tabular-nums text-cream-dim">
        {formatBytes(item.length)}
      </span>
      <span className="pr-1 text-right font-mono text-caption tabular-nums text-cream-dim">
        {formatClock(item.timestamp)}
      </span>
      <span aria-hidden="true" />
    </div>
  );
}
