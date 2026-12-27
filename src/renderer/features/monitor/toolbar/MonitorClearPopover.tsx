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
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-400/30 px-2.5 text-label font-medium text-rose-300 outline-none transition-colors hover:border-rose-400 hover:bg-rose-500/10 hover:text-rose-200 focus-visible:ring-2 focus-visible:ring-cheese/50 disabled:pointer-events-none disabled:opacity-40"
      >
        <Trash2 className="size-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">Clear</span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Clear captured packets"
          className="absolute right-0 top-[calc(100%+8px)] z-40 w-[300px] rounded-lg border border-line-strong bg-surface-3 p-4 shadow-pop"
        >
          <p className="text-body font-medium leading-snug text-cream">
            Clear {packetCount.toLocaleString()} captured {packetCount === 1 ? "packet" : "packets"}
            ?
          </p>
          <p className="mt-1 font-minecraft text-body leading-relaxed text-cream-dim">
            This removes every packet in the current capture. Files you already saved to Downloads
            aren't affected.
          </p>

          <div className="mt-4 flex items-center justify-end gap-2">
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
