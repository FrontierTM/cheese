import type { CaptureDetailLevel, PacketDirection, ProtocolState } from "@shared/contracts/models";
import {
  CAPTURE_DETAIL_LEVEL_META,
  CAPTURE_DETAIL_LEVEL_ORDER,
  countNonDefaultCaptureDetailLevels,
  createDefaultCaptureDetailLevels,
  detailLevelFor,
  withCaptureDetailLevel,
} from "@shared/filters/captureDetail";
import { PACKET_DIRECTION_ORDER, PROTOCOL_STATE_ORDER } from "@shared/filters/hiddenPackets";
import { Gauge, Info, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import type { SelectOption } from "@/renderer/components/ui/forms/select/Select";
import { PanelHeader } from "@/renderer/components/ui/layout/Card";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { DIRECTION_META, STATE_META, stateLabel } from "@/renderer/lib/packets/protocol";
import { formatCount } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { FilterSelect } from "./FiltersControls";

const DETAIL_LEVEL_OPTIONS: readonly SelectOption<CaptureDetailLevel>[] =
  CAPTURE_DETAIL_LEVEL_ORDER.map((level) => {
    const meta = CAPTURE_DETAIL_LEVEL_META[level];
    return { value: level, label: meta.label, description: meta.description };
  });

const LEVEL_SELECT_TONE: Record<CaptureDetailLevel, string> = {
  full: "font-mono text-[11.5px]",
  metadata: "border-amber-400/40 bg-amber-400/[0.06] font-mono text-[11.5px] text-amber-100",
  off: "border-rose-400/40 bg-rose-500/[0.06] font-mono text-[11.5px] text-rose-100",
};

function cellKey(state: ProtocolState, direction: PacketDirection): string {
  return `${state}:${direction}`;
}

/**
 * Per-state and per-direction capture detail policy. Unlike view-only hidden
 * packet types, these levels decide what is retained when a packet arrives.
 */
export function CaptureDetailLevelsCard() {
  const detailLevels = useAppStore((state) => state.detailLevels);
  const setCaptureDetailLevels = useAppStore((state) => state.setCaptureDetailLevels);
  const pushToast = useAppStore((state) => state.pushToast);
  const [pendingKey, setPendingKey] = useState<string | null>(null);

  const overrideCount = countNonDefaultCaptureDetailLevels(detailLevels);
  const pending = pendingKey !== null;

  const handleChange = async (
    state: ProtocolState,
    direction: PacketDirection,
    level: CaptureDetailLevel,
  ) => {
    if (pending) return;
    if (detailLevelFor(detailLevels, state, direction) === level) return;
    setPendingKey(cellKey(state, direction));
    await setCaptureDetailLevels(withCaptureDetailLevel(detailLevels, state, direction, level));
    setPendingKey(null);
  };

  const handleReset = async () => {
    if (pending || overrideCount === 0) return;
    setPendingKey("reset");
    const result = await setCaptureDetailLevels(createDefaultCaptureDetailLevels());
    setPendingKey(null);
    if (result.ok) {
      pushToast({
        kind: "success",
        title: "Detail levels reset",
        description: "Every state and direction captures at Full detail again.",
      });
    }
  };

  return (
    <section aria-label="Capture detail levels" className={cn(STATS_CARD, "flex min-w-0 flex-col")}>
      <PanelHeader
        icon={Gauge}
        tone="amber"
        title="Capture detail levels"
        badge={
          <span className="inline-flex h-6 items-center rounded-full border border-line bg-surface-2 px-2 font-mono text-[10.5px] tabular-nums text-cream-dim">
            {overrideCount === 0
              ? "All full detail"
              : `${formatCount(overrideCount)} ${overrideCount === 1 ? "override" : "overrides"}`}
          </span>
        }
        description="Decide what is retained for newly captured packets by protocol state and direction. Metadata keeps only the summary and size; Skip drops packets before storage. Changes never alter packets already in the capture buffer."
        trailing={
          <Button
            variant="ghost"
            size="sm"
            icon={<RotateCcw className="size-3.5" aria-hidden="true" />}
            disabled={pending || overrideCount === 0}
            title="Set every state and direction back to Full detail"
            onClick={() => void handleReset()}
          >
            Reset all
          </Button>
        }
      />

      <div className="flex flex-col gap-3 p-3">
        <ul className="flex flex-wrap gap-x-4 gap-y-1.5 rounded-md border border-line/70 bg-surface-2/30 px-3 py-2 text-[10.5px] leading-snug text-cream-faint">
          {CAPTURE_DETAIL_LEVEL_ORDER.map((level) => (
            <li key={level} className="flex min-w-0 items-start gap-1.5">
              <span
                aria-hidden="true"
                className={cn(
                  "mt-[3px] size-1.5 shrink-0 rounded-full",
                  level === "full"
                    ? "bg-mint"
                    : level === "metadata"
                      ? "bg-amber-300"
                      : "bg-rose-400",
                )}
              />
              <span className="min-w-0">
                <span className="font-medium text-cream-dim">
                  {CAPTURE_DETAIL_LEVEL_META[level].label}
                </span>{" "}
                {CAPTURE_DETAIL_LEVEL_META[level].description}
              </span>
            </li>
          ))}
        </ul>

        <div className="overflow-hidden rounded-lg border border-line/80 bg-surface-2/30">
          <table className="w-full min-w-[520px] border-collapse text-left">
            <caption className="sr-only">
              Capture detail level for each protocol state and direction
            </caption>
            <thead>
              <tr className="border-b border-line/70 bg-surface-3/55">
                <th
                  scope="col"
                  className="px-3 py-2 text-[10px] font-medium uppercase tracking-[0.14em] text-cream-faint"
                >
                  State
                </th>
                {PACKET_DIRECTION_ORDER.map((direction) => (
                  <th
                    key={direction}
                    scope="col"
                    className={cn(
                      "w-[38%] px-3 py-2 text-[10px] font-medium uppercase tracking-[0.14em]",
                      DIRECTION_META[direction].text,
                    )}
                  >
                    {DIRECTION_META[direction].label}{" "}
                    <span className="font-normal normal-case tracking-normal text-cream-faint">
                      {direction === "incoming" ? "(server → client)" : "(client → server)"}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PROTOCOL_STATE_ORDER.map((state) => (
                <tr key={state} className="border-b border-line/60 last:border-b-0">
                  <th scope="row" className="px-3 py-2 text-[11.5px] font-medium text-cream">
                    <span className="inline-flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={cn("size-1.5 shrink-0 rounded-full", STATE_META[state].dot)}
                      />
                      {stateLabel(state)}
                    </span>
                  </th>
                  {PACKET_DIRECTION_ORDER.map((direction) => {
                    const level = detailLevelFor(detailLevels, state, direction);
                    const key = cellKey(state, direction);
                    const label = `${stateLabel(state)} ${DIRECTION_META[direction].label} capture detail`;
                    return (
                      <td key={direction} className="px-3 py-2">
                        <FilterSelect
                          id={`capture-detail-${key}`}
                          value={level}
                          options={DETAIL_LEVEL_OPTIONS}
                          onChange={(next) => void handleChange(state, direction, next)}
                          disabled={pending}
                          aria-label={label}
                          wrapperClassName="w-full"
                          className={cn(
                            "h-8",
                            LEVEL_SELECT_TONE[level],
                            pendingKey === key && "opacity-60",
                          )}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="flex items-start gap-1.5 text-[10.5px] leading-snug text-cream-faint">
          <Info className="mt-px size-3.5 shrink-0 text-sky-300" aria-hidden="true" />
          <span>
            Metadata-only packets appear in Monitor and Stats and work with metadata search, but
            have no Hex/JSON/Strings preview, content matches, field map, Save, or Resend. Skip
            packets are counted as skipped in the Filters overview.
          </span>
        </p>
      </div>
    </section>
  );
}
