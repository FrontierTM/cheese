import type { HiddenPacketType, HiddenPresetId } from "@shared/contracts/models";
import { HIDDEN_PRESETS } from "@shared/filters/hiddenPackets";
import { EyeOff, ListFilter, RotateCcw, Sparkles } from "lucide-react";
import { useRef } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { usePopoverDismiss } from "@/renderer/lib/hooks/usePopoverDismiss";
import { formatCount } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";

export interface MonitorHiddenPopoverProps {
  open: boolean;
  activeVersion: string;
  hiddenEntries: readonly HiddenPacketType[];
  totalHiddenTypes: number;
  hiddenVisibleCount: number;
  busy: boolean;
  onToggle: () => void;
  onDismiss: () => void;
  onApplyPreset: (preset: HiddenPresetId) => void;
  onShowAll: () => void;
  onManage: () => void;
}

export function MonitorHiddenPopover({
  open,
  activeVersion,
  hiddenEntries,
  totalHiddenTypes,
  hiddenVisibleCount,
  busy,
  onToggle,
  onDismiss,
  onApplyPreset,
  onShowAll,
  onManage,
}: MonitorHiddenPopoverProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  usePopoverDismiss({ open, containerRef: ref, onDismiss });

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          hiddenEntries.length > 0
            ? `Hidden packet types (${hiddenEntries.length} hidden for Java ${activeVersion})`
            : "Hidden packet types"
        }
        title={
          hiddenEntries.length > 0
            ? `${hiddenEntries.length} hidden packet type${hiddenEntries.length === 1 ? "" : "s"} for Java ${activeVersion} (view-only)`
            : "Hide packet types from the Monitor list (view-only)"
        }
        onClick={onToggle}
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cheese/50 disabled:pointer-events-none disabled:opacity-40",
          hiddenEntries.length > 0
            ? "border-sky-400/30 bg-sky-400/[0.08] text-sky-200 hover:border-sky-400/50 hover:bg-sky-400/[0.14]"
            : "border-line/80 bg-surface-2/60 text-cream-dim hover:border-line-strong hover:bg-surface-2 hover:text-cream",
        )}
      >
        <EyeOff className="size-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">Hidden</span>
        {hiddenEntries.length > 0 ? (
          <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full border border-sky-400/30 bg-sky-400/15 px-1 font-mono text-[10px] leading-none tabular-nums text-sky-200">
            {hiddenEntries.length > 99 ? "99+" : hiddenEntries.length}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Hidden packet types"
          className="absolute right-0 top-[calc(100%+8px)] z-40 w-[340px] rounded-xl border border-white/[0.08] bg-surface-3/95 p-4 shadow-pop backdrop-blur-xl"
        >
          <div className="flex items-start gap-2.5">
            <span
              className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-sky-400/30 bg-sky-400/10 text-sky-300"
              aria-hidden="true"
            >
              <EyeOff className="size-3.5" />
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-medium leading-snug text-cream">
                Hidden packet types · Java {activeVersion}
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-cream-dim">
                View-only: hidden rows leave the Monitor list but stay captured, counted in Stats,
                saved, and resendable. Use capture exclusions on the Filters page to drop packets
                before storage.
              </p>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-1.5">
            {HIDDEN_PRESETS.map((preset) => (
              <Button
                key={preset.id}
                variant="outline"
                size="xs"
                icon={<Sparkles className="size-3" aria-hidden="true" />}
                disabled={busy}
                title={preset.description}
                onClick={() => onApplyPreset(preset.id)}
              >
                {preset.name}
              </Button>
            ))}
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2">
            <Button
              variant="ghost"
              size="xs"
              icon={<RotateCcw className="size-3" aria-hidden="true" />}
              disabled={busy || totalHiddenTypes === 0}
              title="Clear every hidden packet type (all Java versions)"
              onClick={onShowAll}
            >
              Show all
            </Button>
            <span className="font-mono text-[10.5px] tabular-nums text-cream-faint">
              {formatCount(hiddenEntries.length)} hidden · {formatCount(hiddenVisibleCount)} row
              {hiddenVisibleCount === 1 ? "" : "s"} in view
            </span>
          </div>

          <div className="mt-3 flex items-center justify-between gap-2 border-t border-line/70 pt-2.5">
            <span className="text-[10.5px] text-cream-faint">
              Persisted per Java version · capture untouched
            </span>
            <Button
              variant="outline"
              size="xs"
              icon={<ListFilter className="size-3" aria-hidden="true" />}
              onClick={onManage}
            >
              Manage
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
