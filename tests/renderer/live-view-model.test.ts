import { describe, expect, test } from "bun:test";
import { createIdleLiveViewStatus, type LiveViewStatus } from "@shared/live/liveView";
import {
  describeLiveBadge,
  describeLiveStage,
  formatLivePosition,
  formatLiveSource,
  parseResolutionKey,
  resolutionKey,
} from "@/renderer/features/live/liveViewModel";

function status(overrides: Partial<LiveViewStatus>): LiveViewStatus {
  return { ...createIdleLiveViewStatus(), ...overrides };
}

describe("live view model", () => {
  test("describes source and header badges for bot, session, and idle states", () => {
    expect(formatLiveSource({ source: "bot", username: "ProbeBot" })).toBe("Bot · ProbeBot");
    expect(formatLiveSource({ source: "session", username: null })).toBe("Session");
    expect(formatLiveSource({ source: null, username: null })).toBe("No active session");

    expect(
      describeLiveBadge(status({ source: "bot", state: "ready", username: "ProbeBot" }), false),
    ).toEqual({
      label: "Bot · ProbeBot",
      tone: "live",
    });
    expect(
      describeLiveBadge(
        status({ source: "session", state: "connecting", username: "Steve" }),
        false,
      ),
    ).toEqual({ label: "Session · Steve · connecting", tone: "pending" });
    expect(
      describeLiveBadge(status({ source: "session", state: "error", username: "Steve" }), false),
    ).toEqual({
      label: "Session · Steve · error",
      tone: "error",
    });
    expect(describeLiveBadge(status({}), false)).toEqual({
      label: "No active session",
      tone: "idle",
    });
    expect(
      describeLiveBadge(status({ source: "bot", state: "ready", username: "ProbeBot" }), true),
    ).toEqual({
      label: "Paused",
      tone: "paused",
    });
  });

  test("describes empty-stage messages in priority order", () => {
    expect(
      describeLiveStage({
        status: status({ source: "bot", state: "error", message: "Kicked" }),
        paused: true,
        streamError: "boom",
      }),
    ).toMatchObject({ tone: "paused", title: "Live view paused" });

    expect(
      describeLiveStage({
        status: status({ source: "bot", state: "ready" }),
        paused: false,
        streamError: "render failed",
      }),
    ).toEqual({
      tone: "error",
      title: "Could not render this frame",
      description: "render failed",
    });

    expect(
      describeLiveStage({
        status: status({ source: "bot", state: "error", message: "Kicked" }),
        paused: false,
        streamError: null,
      }),
    ).toEqual({ tone: "error", title: "Bot session error", description: "Kicked" });

    expect(
      describeLiveStage({
        status: status({ source: "session", state: "connecting", message: "Joining…" }),
        paused: false,
        streamError: null,
      }),
    ).toEqual({
      tone: "connecting",
      title: "Waiting for the Minecraft session",
      description: "Joining…",
    });

    expect(
      describeLiveStage({
        status: status({}),
        paused: false,
        streamError: null,
      }),
    ).toMatchObject({ tone: "idle", title: "No active session" });
  });

  test("formats frame position and parses resolution keys", () => {
    expect(formatLivePosition({ position: null, yawDegrees: 0, pitchDegrees: 0 })).toBeNull();
    expect(
      formatLivePosition({
        position: { x: 10.5, y: 65, z: -4.25 },
        yawDegrees: 90.4,
        pitchDegrees: -15.2,
      }),
    ).toBe("XYZ 10.5 / 65.0 / -4.3 · Yaw 90° · Pitch -15°");

    expect(resolutionKey(640, 360)).toBe("640x360");
    expect(parseResolutionKey("480x270")).toEqual({ width: 480, height: 270 });
    expect(parseResolutionKey("custom")).toBeNull();
    expect(parseResolutionKey("480x")).toBeNull();
  });
});
