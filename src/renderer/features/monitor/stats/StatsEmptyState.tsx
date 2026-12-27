import { Server } from "lucide-react";
import { CheeseMark } from "@/branding";
import { Button } from "@/renderer/components/ui/actions/Button";

/** Empty-state card shown when the capture has no packets to analyze. */
export function StatsEmptyState({ onBackToMonitor }: { onBackToMonitor: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-center">
      <div className="flex max-w-[380px] flex-col items-center">
        <CheeseMark size={28} className="opacity-60" />
        <h2 className="mt-4 text-heading font-semibold text-cream">No traffic to analyze yet</h2>
        <p className="mt-1.5 font-minecraft text-body leading-relaxed text-cream-dim">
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
