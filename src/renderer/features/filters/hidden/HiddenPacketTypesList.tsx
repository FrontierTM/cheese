import type { HiddenPacketType, PacketTypeInfo } from "@shared/contracts/models";
import { hiddenPacketTypeKey, isPacketTypeHidden } from "@shared/filters/hiddenPackets";
import { payloadBasePacketName } from "@shared/protocol/customPayload";
import { CircleAlert } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { Checkbox } from "@/renderer/components/ui/forms/Checkbox";
import { Label } from "@/renderer/components/ui/forms/Label";
import { DIRECTION_META, STATE_META, stateLabel } from "@/renderer/lib/packets/protocol";
import { formatCount, formatPacketId } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import type { PacketTypeGroup, PacketTypesLoadState } from "./hiddenPacketTypesModel";

interface HiddenPacketTypesListProps {
  loadState: PacketTypesLoadState;
  version: string;
  hiddenEntries: readonly HiddenPacketType[];
  capturedCounts: ReadonlyMap<string, number>;
  filteredTypes: readonly PacketTypeInfo[];
  groups: readonly PacketTypeGroup[];
  pending: boolean;
  onRetry: () => void;
  onToggle: (type: PacketTypeInfo, hidden: boolean) => void;
}

/** Loading/error/empty states and grouped packet-type checkboxes. */
export function HiddenPacketTypesList({
  loadState,
  version,
  hiddenEntries,
  capturedCounts,
  filteredTypes,
  groups,
  pending,
  onRetry,
  onToggle,
}: HiddenPacketTypesListProps) {
  return loadState.status === "loading" ? (
    <div className="flex items-center justify-center gap-2 px-4 py-10 text-label text-cream-dim">
      <Spinner className="size-4 text-cheese-soft" />
      Loading Java {version} packet types…
    </div>
  ) : loadState.status === "error" ? (
    <div
      role="alert"
      className="flex flex-col items-center gap-2 px-4 py-8 text-center text-label text-rose-200"
    >
      <CircleAlert className="size-4 text-rose-300" aria-hidden="true" />
      <p>Couldn&apos;t load packet types: {loadState.error}</p>
      <Button variant="outline" size="xs" onClick={onRetry}>
        Retry
      </Button>
    </div>
  ) : filteredTypes.length === 0 ? (
    <p className="px-4 py-8 text-center font-minecraft text-label text-cream-faint">
      No packet types match this filter. Clear the search or choose another state or direction.
    </p>
  ) : (
    <div className="max-h-[380px] overflow-y-auto p-2.5">
      {groups.map((group) => {
        const hiddenInGroup = group.types.filter((type) =>
          isPacketTypeHidden(type, hiddenEntries),
        ).length;
        return (
          <fieldset
            key={group.key}
            aria-label={`${stateLabel(group.state)} ${DIRECTION_META[group.direction].label} packet types`}
            className="mb-3 min-w-0 border-0 p-0 last:mb-0"
          >
            <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-surface-2 px-2 py-1.5">
              <span
                aria-hidden="true"
                className={cn("size-1.5 shrink-0 rounded-full", STATE_META[group.state].dot)}
              />
              <span className="text-caption font-medium text-cream">{stateLabel(group.state)}</span>
              <span
                className={cn("text-caption font-medium", DIRECTION_META[group.direction].text)}
              >
                {DIRECTION_META[group.direction].label}
              </span>
              <span className="ml-auto font-mono text-micro tabular-nums text-cream-faint">
                {formatCount(hiddenInGroup)} / {formatCount(group.types.length)} hidden
              </span>
            </div>
            <ul className="mt-1.5 grid gap-1 sm:grid-cols-2 xl:grid-cols-3">
              {group.types.map((type) => {
                const key = hiddenPacketTypeKey(type);
                const checked = isPacketTypeHidden(type, hiddenEntries);
                const captured = capturedCounts.get(
                  hiddenPacketTypeKey({
                    state: type.state,
                    direction: type.direction,
                    name: payloadBasePacketName(type.name),
                  }),
                );
                const checkboxId = `hidden-type-${type.state}-${type.direction}-${type.packetId}-${encodeURIComponent(type.name)}`;
                return (
                  <li key={key} className="min-w-0">
                    <div
                      className={cn(
                        "flex min-w-0 items-center gap-2 rounded border px-2 py-1.5 transition-colors",
                        checked
                          ? "border-cheese/50 bg-cheese/[0.06]"
                          : "border-line bg-surface-2 hover:border-line-strong hover:bg-surface-2",
                        pending && "opacity-60",
                      )}
                    >
                      <Checkbox
                        id={checkboxId}
                        checked={checked}
                        disabled={pending}
                        onChange={(event) => onToggle(type, event.target.checked)}
                      />
                      <Label
                        htmlFor={checkboxId}
                        className={cn(
                          "flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-caption font-normal leading-normal text-cream",
                          pending && "cursor-default",
                        )}
                      >
                        <span
                          className="min-w-0 truncate font-mono text-caption text-cream"
                          title={type.name}
                        >
                          {type.name}
                        </span>
                        <span className="shrink-0 font-mono text-micro text-cream-faint">
                          {formatPacketId(type.packetId)}
                        </span>
                      </Label>
                      {captured ? (
                        <span
                          className="shrink-0 font-mono text-micro tabular-nums text-cream-faint"
                          title={`${formatCount(captured)} captured ${captured === 1 ? "packet" : "packets"} in this version`}
                        >
                          {formatCount(captured)}
                        </span>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        );
      })}
    </div>
  );
}
