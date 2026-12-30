import type { LiveViewFrameMeta, LiveViewStatus } from "@shared/live/liveView";
import { CircleAlert, MonitorOff, Pause } from "lucide-react";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { cn } from "@/renderer/lib/ui/cn";
import {
  describeLiveStage,
  formatLivePosition,
  formatLiveSource,
  type LiveStageMessage,
} from "./liveViewModel";

export interface LiveViewStageProps {
  status: LiveViewStatus;
  paused: boolean;
  frameSrc: string | null;
  meta: LiveViewFrameMeta | null;
  streamError: string | null;
}

function EmptyStateIcon({ tone }: { tone: LiveStageMessage["tone"] }) {
  if (tone === "connecting") {
    return <Spinner className="size-5 text-amber-200" />;
  }
  if (tone === "error") {
    return <CircleAlert className="size-5 text-rose-300" aria-hidden="true" />;
  }
  if (tone === "paused") {
    return <Pause className="size-5 text-amber-200" aria-hidden="true" />;
  }
  return <MonitorOff className="size-5 text-cream-faint" aria-hidden="true" />;
}

function EmptyState({ message }: { message: LiveStageMessage }) {
  return (
    <div className="flex max-w-[440px] flex-col items-center gap-3 px-6 py-8 text-center">
      <span
        className={cn(
          "inline-flex size-11 items-center justify-center rounded-full border bg-surface-2",
          message.tone === "error"
            ? "border-rose-400/30"
            : message.tone === "connecting" || message.tone === "paused"
              ? "border-amber-400/30"
              : "border-line",
        )}
      >
        <EmptyStateIcon tone={message.tone} />
      </span>
      <div>
        <p
          className={cn(
            "font-minecraft text-title leading-snug",
            message.tone === "error"
              ? "text-rose-200"
              : message.tone === "connecting" || message.tone === "paused"
                ? "text-amber-100"
                : "text-cream",
          )}
        >
          {message.title}
        </p>
        <p className="mt-1.5 font-minecraft text-label leading-relaxed text-cream-faint">
          {message.description}
        </p>
      </div>
    </div>
  );
}

export function LiveViewStage({ status, paused, frameSrc, meta, streamError }: LiveViewStageProps) {
  const message = describeLiveStage({ status, paused, streamError });
  const position = meta ? formatLivePosition(meta) : null;

  return (
    <main
      aria-label="Live game view"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-ink-deep p-3"
    >
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg border border-line bg-black">
        {frameSrc ? (
          <img
            src={frameSrc}
            alt={`Live view of ${meta ? formatLiveSource(meta) : "the active session"}`}
            className="max-h-full max-w-full object-contain"
            draggable={false}
          />
        ) : (
          <EmptyState message={message} />
        )}

        {frameSrc && paused ? (
          <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-md border border-amber-400/30 bg-ink/80 px-2 py-1 text-caption font-medium text-amber-200 backdrop-blur-sm">
            <Pause className="size-3.5" aria-hidden="true" />
            Paused — showing last frame
          </span>
        ) : null}

        {frameSrc && meta ? (
          <div className="pointer-events-none absolute inset-x-3 bottom-3 flex flex-wrap items-end justify-between gap-1.5">
            <span className="max-w-full truncate rounded-md border border-white/10 bg-ink/75 px-2 py-1 font-mono text-caption text-cream-dim backdrop-blur-sm">
              {formatLiveSource(meta)}
            </span>
            {position ? (
              <span className="max-w-full truncate rounded-md border border-white/10 bg-ink/75 px-2 py-1 font-mono text-caption tabular-nums text-cream-dim backdrop-blur-sm">
                {position}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </main>
  );
}
