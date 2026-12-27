import { useState } from "react";
import { STATE_META } from "@/renderer/lib/packets/protocol";
import type { StateStat } from "@/renderer/lib/stats";
import { formatBytes, formatCount, formatPercent } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { type SegmentedOption, SegmentedRadio, STATS_CARD } from "./StatsUi";

type StateMetric = "packets" | "bytes";

const METRIC_OPTIONS: readonly SegmentedOption<StateMetric>[] = [
  { value: "packets", label: "Packets" },
  { value: "bytes", label: "Bytes" },
];

interface StateBreakdownProps {
  states: readonly StateStat[];
  totalPackets: number;
  totalBytes: number;
}

/** Stacked state share bar plus a compact table of packet/bandwidth totals. */
export function StateBreakdown({ states, totalPackets, totalBytes }: StateBreakdownProps) {
  const [metric, setMetric] = useState<StateMetric>("packets");

  const barLabel = states
    .map((state) => {
      const part = metric === "packets" ? state.packets : state.bytes;
      const total = metric === "packets" ? totalPackets : totalBytes;
      return `${state.label} ${formatPercent(part, total)}`;
    })
    .join(", ");

  return (
    <section
      aria-label="Protocol state breakdown"
      className={cn(STATS_CARD, "flex flex-col overflow-hidden")}
    >
      <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-title font-semibold text-cream">Protocol states</h3>
          <p className="mt-0.5 font-minecraft text-label leading-snug text-cream-faint">
            Share of traffic by protocol state
          </p>
        </div>
        <SegmentedRadio
          label="Protocol state share metric"
          value={metric}
          options={METRIC_OPTIONS}
          onChange={setMetric}
        />
      </header>

      <div className="flex flex-1 flex-col px-4 py-3.5">
        <div
          role="img"
          aria-label={`Stacked bar of protocol state shares: ${barLabel}`}
          className="flex h-2.5 w-full gap-px overflow-hidden rounded-full bg-surface-2"
        >
          {states.map((state) => {
            const share = metric === "packets" ? state.packetsShare : state.bytesShare;
            if (share <= 0) return null;
            return (
              <span
                key={state.state}
                title={`${state.label}: ${formatPercent(state.packets, totalPackets)} of packets · ${formatPercent(state.bytes, totalBytes)} of bandwidth`}
                className={cn(
                  "h-full first:rounded-l-full last:rounded-r-full",
                  STATE_META[state.state].dot,
                )}
                style={{ width: `${share * 100}%` }}
              />
            );
          })}
        </div>

        <table className="mt-3.5 w-full border-collapse">
          <caption className="sr-only">Packet counts and bandwidth by protocol state</caption>
          <thead>
            <tr className="text-caption font-medium">
              <th scope="col" className="pb-1.5 text-left font-medium text-cream-faint">
                State
              </th>
              <th
                scope="col"
                className={cn(
                  "pb-1.5 text-right font-medium transition-colors",
                  metric === "packets" ? "text-cream-dim" : "text-cream-faint",
                )}
              >
                Packets
              </th>
              <th
                scope="col"
                className={cn(
                  "pb-1.5 pl-3 text-right font-medium transition-colors",
                  metric === "bytes" ? "text-cream-dim" : "text-cream-faint",
                )}
              >
                Bandwidth
              </th>
            </tr>
          </thead>
          <tbody>
            {states.map((state) => (
              <tr key={state.state} className="border-t border-line">
                <th scope="row" className="py-[7px] pr-2 text-left font-normal">
                  <span className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={cn("size-2 shrink-0 rounded-full", STATE_META[state.state].dot)}
                    />
                    <span className="text-label font-medium text-cream">{state.label}</span>
                  </span>
                </th>
                <td
                  className={cn(
                    "py-[7px] text-right font-mono text-caption tabular-nums transition-colors",
                    metric === "packets" ? "text-cream" : "text-cream-dim",
                  )}
                >
                  {formatCount(state.packets)}{" "}
                  <span className="text-cream-faint">
                    · {formatPercent(state.packets, totalPackets)}
                  </span>
                </td>
                <td
                  className={cn(
                    "py-[7px] pl-3 text-right font-mono text-caption tabular-nums transition-colors",
                    metric === "bytes" ? "text-cream" : "text-cream-dim",
                  )}
                >
                  {formatBytes(state.bytes)}{" "}
                  <span className="text-cream-faint">
                    · {formatPercent(state.bytes, totalBytes)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <p className="mt-auto pt-3 text-micro text-cream-faint">
          Bar shows share of {metric === "packets" ? "packets" : "bandwidth"} ·{" "}
          {formatCount(states.length)} {states.length === 1 ? "state" : "states"} in this scope.
        </p>
      </div>
    </section>
  );
}
