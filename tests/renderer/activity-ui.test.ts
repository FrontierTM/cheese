import { describe, expect, test } from "bun:test";
import { createEmptyBotServiceSnapshot, sanitizeBotServiceSnapshot } from "@shared/contracts/bots";
import { createDefaultMcpUsage, sanitizeMcpUsage } from "@shared/mcp/usage";
import {
  activeMcpCall,
  botStatePresentation,
  topMcpNames,
} from "@/renderer/lib/activity/activityUi";
import { formatRelativeTime } from "@/renderer/lib/text/format";

describe("activity UI helpers", () => {
  test("formatRelativeTime renders compact ages and handles invalid timestamps", () => {
    const now = 10_000_000_000;
    expect(formatRelativeTime(now, now)).toBe("just now");
    expect(formatRelativeTime(now - 999, now)).toBe("just now");
    expect(formatRelativeTime(now - 5_000, now)).toBe("5s ago");
    expect(formatRelativeTime(now - 120_000, now)).toBe("2m ago");
    expect(formatRelativeTime(now - 7_200_000, now)).toBe("2h ago");
    expect(formatRelativeTime(0, now)).toBe("—");
    expect(formatRelativeTime(Number.NaN, now)).toBe("—");
  });

  test("botStatePresentation maps every lifecycle state to readable status", () => {
    expect(botStatePresentation("ready")).toEqual({
      label: "Ready",
      dot: "bg-mint",
      text: "text-mint",
    });
    expect(botStatePresentation("connecting").label).toBe("Connecting");
    expect(botStatePresentation("spawning").label).toBe("Logging in");
    expect(botStatePresentation("error").label).toBe("Error");
    expect(botStatePresentation("disconnected").label).toBe("Disconnected");
  });

  test("topMcpNames sorts by call count and activeMcpCall picks the running entry", () => {
    const usage = sanitizeMcpUsage({
      ...createDefaultMcpUsage(),
      calls: 5,
      activeCalls: 1,
      byName: {
        "tool:get_overview": {
          calls: 3,
          errors: 0,
          lastCalledAt: 100,
          lastDurationMs: 5,
        },
        "tool:bot_chat": {
          calls: 1,
          errors: 1,
          lastCalledAt: 200,
          lastDurationMs: 9,
        },
        "resource:overview": {
          calls: 2,
          errors: 0,
          lastCalledAt: 150,
          lastDurationMs: 12,
        },
        bogus: { calls: 99, errors: 0, lastCalledAt: 1, lastDurationMs: 1 },
      },
      recent: [
        {
          id: 1,
          kind: "tool",
          name: "get_overview",
          status: "ok",
          startedAt: 100,
          completedAt: 105,
          durationMs: 5,
          error: null,
        },
        {
          id: 2,
          kind: "tool",
          name: "bot_chat",
          status: "running",
          startedAt: 200,
          completedAt: null,
          durationMs: null,
          error: null,
        },
      ],
    });
    expect(topMcpNames(usage).map((row) => [row.name, row.calls])).toEqual([
      ["get_overview", 3],
      ["overview", 2],
      ["bot_chat", 1],
    ]);
    expect(activeMcpCall(usage)?.name).toBe("bot_chat");
  });
});

describe("activity snapshot sanitizers", () => {
  test("sanitizeMcpUsage drops malformed entries and bounds recent calls", () => {
    const sanitized = sanitizeMcpUsage({
      requests: -4,
      activeRequests: 1.9,
      calls: "bad",
      recent: [
        {
          id: 5,
          kind: "tool",
          name: "  search_packets  ",
          status: "ok",
          startedAt: 10,
          completedAt: 20,
          durationMs: 10,
          error: null,
        },
        { id: 1, name: "" },
        "nope",
      ],
      byName: {
        "tool:search_packets": {
          calls: 2,
          errors: 1,
          lastCalledAt: 20,
          lastDurationMs: 4,
        },
      },
    });
    expect(sanitized.requests).toBe(0);
    expect(sanitized.activeRequests).toBe(1);
    expect(sanitized.calls).toBe(0);
    expect(sanitized.recent).toHaveLength(1);
    expect(sanitized.recent[0]).toMatchObject({
      name: "search_packets",
      durationMs: 10,
      status: "ok",
    });
    expect(sanitized.byName["tool:search_packets"]).toEqual({
      calls: 2,
      errors: 1,
      lastCalledAt: 20,
      lastDurationMs: 4,
    });
  });

  test("sanitizeBotServiceSnapshot recomputes counts and drops invalid bots", () => {
    expect(sanitizeBotServiceSnapshot(null)).toEqual(createEmptyBotServiceSnapshot());
    const sanitized = sanitizeBotServiceSnapshot({
      total: 99,
      bots: [
        {
          id: "bot-1",
          username: "ProbeBot",
          host: "play.example.com",
          port: 25565,
          state: "ready",
          lastActivityAt: 500,
          position: { x: 1, y: 2, z: 3 },
          warnings: ["warn"],
        },
        { id: "bad" },
        "garbage",
      ],
      recentActivity: [
        {
          id: 2,
          botId: "bot-1",
          username: "ProbeBot",
          kind: "action",
          message: "Chat: hi",
          timestamp: 400,
          status: "ok",
        },
        { id: 1, message: "" },
      ],
    });
    expect(sanitized.total).toBe(1);
    expect(sanitized.active).toBe(1);
    expect(sanitized.ready).toBe(1);
    expect(sanitized.bots[0]).toMatchObject({
      id: "bot-1",
      username: "ProbeBot",
      state: "ready",
      auth: "offline",
      position: { x: 1, y: 2, z: 3 },
      warnings: ["warn"],
    });
    expect(sanitized.recentActivity).toHaveLength(1);
    expect(sanitized.recentActivity[0]?.message).toBe("Chat: hi");
  });
});
