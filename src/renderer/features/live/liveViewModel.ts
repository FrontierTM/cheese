import type { LiveViewFrameMeta, LiveViewStatus } from "@shared/live/liveView";

export type LiveBadgeTone = "live" | "pending" | "error" | "idle" | "paused";

export interface LiveBadge {
  label: string;
  tone: LiveBadgeTone;
}

export interface LiveStageMessage {
  tone: "idle" | "connecting" | "error" | "paused";
  title: string;
  description: string;
}

export const LIVE_BADGE_STYLES: Record<LiveBadgeTone, { dot: string; text: string }> = {
  live: { dot: "bg-mint", text: "text-mint" },
  pending: { dot: "bg-amber-400", text: "text-amber-200" },
  error: { dot: "bg-rose-400", text: "text-rose-300" },
  idle: { dot: "bg-cream-faint", text: "text-cream-faint" },
  paused: { dot: "bg-amber-400", text: "text-amber-200" },
};

export function formatLiveSource(status: Pick<LiveViewStatus, "source" | "username">): string {
  if (!status.source) return "No active session";
  const kind = status.source === "bot" ? "Bot" : "Session";
  return status.username ? `${kind} · ${status.username}` : kind;
}

/** Header badge describing the live source and stream state. */
export function describeLiveBadge(
  status: Pick<LiveViewStatus, "source" | "state" | "username">,
  paused: boolean,
): LiveBadge {
  if (paused) return { label: "Paused", tone: "paused" };
  if (status.state === "ready") return { label: formatLiveSource(status), tone: "live" };
  if (status.state === "connecting") {
    return { label: `${formatLiveSource(status)} · connecting`, tone: "pending" };
  }
  if (status.state === "error") {
    return { label: `${formatLiveSource(status)} · error`, tone: "error" };
  }
  return { label: "No active session", tone: "idle" };
}

/** Empty-state copy shown over the stage whenever no frame is available. */
export function describeLiveStage(options: {
  status: LiveViewStatus;
  paused: boolean;
  streamError: string | null;
}): LiveStageMessage {
  const { status, paused, streamError } = options;
  if (paused) {
    return {
      tone: "paused",
      title: "Live view paused",
      description: "Press Resume to keep rendering the active session.",
    };
  }
  if (status.state === "error") {
    return {
      tone: "error",
      title: status.source === "bot" ? "Bot session error" : "Session error",
      description: streamError ?? status.message ?? "The active session reported an error.",
    };
  }
  if (streamError) {
    return { tone: "error", title: "Could not render this frame", description: streamError };
  }
  if (status.state === "connecting") {
    return {
      tone: "connecting",
      title:
        status.source === "bot"
          ? "Waiting for the bot to spawn"
          : "Waiting for the Minecraft session",
      description: status.message ?? "Cheese is preparing the packet renderer…",
    };
  }
  return {
    tone: "idle",
    title: "No active session",
    description:
      "Start listening and join from Minecraft, or launch a bot. This window follows whichever session becomes active.",
  };
}

/** Bottom-left frame readout: player position and camera angles. */
export function formatLivePosition(
  meta: Pick<LiveViewFrameMeta, "position" | "yawDegrees" | "pitchDegrees">,
): string | null {
  if (!meta.position) return null;
  const { x, y, z } = meta.position;
  return `XYZ ${x.toFixed(1)} / ${y.toFixed(1)} / ${z.toFixed(1)} · Yaw ${Math.round(meta.yawDegrees)}° · Pitch ${Math.round(meta.pitchDegrees)}°`;
}

export function resolutionKey(width: number, height: number): string {
  return `${width}x${height}`;
}

export function parseResolutionKey(key: string): { width: number; height: number } | null {
  const match = /^(\d+)x(\d+)$/.exec(key);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isInteger(width) || !Number.isInteger(height)) return null;
  return { width, height };
}
