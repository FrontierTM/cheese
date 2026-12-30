import type { LiveViewFrameMeta, LiveViewSettings, LiveViewStatus } from "@shared/live/liveView";
import { Pause, Play, SlidersHorizontal } from "lucide-react";
import { CheeseMark } from "@/renderer/branding";
import { Button } from "@/renderer/components/ui/actions/Button";
import { cn } from "@/renderer/lib/ui/cn";
import { describeLiveBadge, LIVE_BADGE_STYLES } from "./liveViewModel";
import type { LiveViewStreamStats } from "./useLiveViewStream";

export interface LiveViewHeaderProps {
  settings: LiveViewSettings;
  status: LiveViewStatus;
  paused: boolean;
  meta: LiveViewFrameMeta | null;
  hasFrame: boolean;
  stats: LiveViewStreamStats;
  panelOpen: boolean;
  onTogglePaused: () => void;
  onTogglePanel: () => void;
}

function FrameRateReadout({
  paused,
  hasFrame,
  targetFps,
  stats,
}: Pick<LiveViewHeaderProps, "paused" | "hasFrame" | "stats"> & { targetFps: number }) {
  if (paused) return <span title="Stream paused">Paused</span>;
  if (!hasFrame) return <span title="Target frame rate">{targetFps} fps target</span>;
  return <span title="Measured frames per second">{stats.actualFps.toFixed(1)} fps</span>;
}

export function LiveViewHeader({
  settings,
  status,
  paused,
  meta,
  hasFrame,
  stats,
  panelOpen,
  onTogglePaused,
  onTogglePanel,
}: LiveViewHeaderProps) {
  const badge = describeLiveBadge(status, paused);
  const badgeStyle = LIVE_BADGE_STYLES[badge.tone];
  const frameWidth = meta?.width ?? settings.width;
  const frameHeight = meta?.height ?? settings.height;

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-surface px-3">
      <div className="flex min-w-0 items-center gap-2">
        <CheeseMark size={20} />
        <span className="shrink-0 font-minecraft text-body font-bold text-cream">Live view</span>
        <span className="h-4 w-px shrink-0 bg-line-strong" aria-hidden="true" />
        <span
          aria-live="polite"
          className={cn(
            "inline-flex min-w-0 items-center gap-1.5 text-caption font-medium",
            badgeStyle.text,
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              badgeStyle.dot,
              !paused && status.state === "ready" && "animate-pulse",
            )}
          />
          <span className="truncate">{badge.label}</span>
        </span>
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-3">
        <div className="hidden items-center gap-3 font-mono text-caption tabular-nums text-cream-dim sm:flex">
          <FrameRateReadout
            paused={paused}
            hasFrame={hasFrame}
            targetFps={settings.fps}
            stats={stats}
          />
          <span title="Time to render the last frame">
            {hasFrame ? `${Math.round(stats.renderMs)} ms` : "—"}
          </span>
          <span title="Frame size">
            {frameWidth}×{frameHeight}
          </span>
        </div>
        <Button
          variant="outline"
          size="xs"
          icon={
            paused ? (
              <Play className="size-3.5" aria-hidden="true" />
            ) : (
              <Pause className="size-3.5" aria-hidden="true" />
            )
          }
          onClick={onTogglePaused}
        >
          {paused ? "Resume" : "Pause"}
        </Button>
        <Button
          variant={panelOpen ? "primary" : "outline"}
          size="xs"
          icon={<SlidersHorizontal className="size-3.5" aria-hidden="true" />}
          aria-pressed={panelOpen}
          onClick={onTogglePanel}
        >
          Settings
        </Button>
      </div>
    </header>
  );
}
