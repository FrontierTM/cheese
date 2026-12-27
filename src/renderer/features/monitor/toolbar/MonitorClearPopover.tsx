import { Trash2 } from "lucide-react";
import { useRef } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { usePopoverDismiss } from "@/renderer/lib/hooks/usePopoverDismiss";

export interface MonitorClearPopoverProps {
  open: boolean;
  packetCount: number;
  clearing: boolean;
  onToggle: () => void;
  onDismiss: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function MonitorClearPopover({
  open,
  packetCount,
  clearing,
  onToggle,
  onDismiss,
  onCancel,
  onConfirm,
}: MonitorClearPopoverProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  usePopoverDismiss({ open, containerRef: ref, onDismiss });

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={
          packetCount === 0
            ? "No captured packets to clear"
            : `Clear ${packetCount} captured ${packetCount === 1 ? "packet" : "packets"}`
        }
        disabled={packetCount === 0}
        onClick={onToggle}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-400/25 bg-rose-500/[0.06] px-2.5 text-[12px] font-medium text-rose-300 outline-none transition-colors hover:border-rose-400/45 hover:bg-rose-500/[0.12] hover:text-rose-200 focus-visible:ring-2 focus-visible:ring-rose-400/50 disabled:pointer-events-none disabled:opacity-35"
      >
        <Trash2 className="size-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">Clear</span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Clear captured packets"
          className="absolute right-0 top-[calc(100%+8px)] z-40 w-[300px] rounded-xl border border-white/[0.08] bg-surface-3/95 p-4 shadow-pop backdrop-blur-xl"
        >
          <div className="flex items-start gap-2.5">
            <span
              className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-rose-400/30 bg-rose-500/10 text-rose-300"
              aria-hidden="true"
            >
              <Trash2 className="size-3.5" />
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-medium leading-snug text-cream">
                Clear {packetCount.toLocaleString()} captured{" "}
                {packetCount === 1 ? "packet" : "packets"}?
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-cream-dim">
                This removes every packet in the current capture. Files you already saved to
                Downloads aren't affected.
              </p>
            </div>
          </div>

          <div className="mt-3.5 flex items-center justify-end gap-2">
            <Button variant="outline" size="sm" onClick={onCancel}>
              Cancel
            </Button>
            <Button
              variant="roseSolid"
              size="sm"
              loading={clearing}
              icon={<Trash2 className="size-3.5" aria-hidden="true" />}
              onClick={onConfirm}
            >
              {clearing ? "Clearing…" : "Clear packets"}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
