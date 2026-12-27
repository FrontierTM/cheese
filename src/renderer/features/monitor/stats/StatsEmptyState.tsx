import { Server } from "lucide-react";
import { CheeseMark } from "@/branding";
import { Button } from "@/renderer/components/ui/actions/Button";
import { cn } from "@/renderer/lib/ui/cn";
import { STATS_CARD } from "./StatsUi";

/** Empty-state card shown when the capture has no packets to analyze. */
export function StatsEmptyState({ onBackToMonitor }: { onBackToMonitor: () => void }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3">
      <div
        className={cn(
          STATS_CARD,
          "flex h-full min-h-[420px] flex-col items-center justify-center px-6 py-12 text-center",
        )}
      >
        <div
          className="relative mb-5 flex size-16 items-center justify-center rounded-2xl border border-white/[0.07] bg-surface-2/70 shadow-card"
          aria-hidden="true"
        >
          <CheeseMark size={30} className="opacity-70" />
        </div>

        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-cheese-soft/90">
          Traffic Stats
        </p>
        <h2 className="mt-2 text-[18px] font-semibold tracking-[-0.015em] text-cream">
          No traffic to analyze yet
        </h2>
        <p className="mt-1.5 max-w-[340px] text-[12.5px] leading-relaxed text-cream-dim">
          Join a server through Cheese and this view will fill with packet counts, bandwidth, and
          traffic charts.
        </p>
        <Button
          variant="outline"
          size="sm"
          icon={<Server className="size-3.5" aria-hidden="true" />}
          onClick={onBackToMonitor}
          className="mt-5"
        >
          Back to Monitor
        </Button>
      </div>
    </div>
  );
}
