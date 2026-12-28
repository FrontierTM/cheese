// WebStorm's ES6UnusedImports false-positives on `test` when a literal contains the word "test".
//noinspection ES6UnusedImports
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createDefaultMcpUsage, MCP_USAGE_RECENT_LIMIT } from "@shared/mcp/usage";
import { generateMcpAuthToken } from "@shared/settings/mcp";
import { AppService, type OutboundMessage } from "@/main/app/AppService";
import { McpUsageTracker } from "@/main/mcp/McpUsageTracker";
import { createFakeMineflayerBot, type FakeBotFixture } from "../support/botFixtures";
import { getFreePort, makeTempDir, waitUntil } from "../support/helpers";
import { registerTestResources } from "../support/testResources";

const { cleanups } = registerTestResources();

function setupApp() {
  const root = makeTempDir("mcp-activity");
  cleanups.push(root);
  const messages: OutboundMessage[] = [];
  const fixtures: FakeBotFixture[] = [];
  const service = new AppService({
    dataDir: join(root, "data"),
    downloadsDir: join(root, "downloads"),
    emit: (message) => messages.push(message),
    configWatchIntervalMs: 0,
    joinServerFactory: () => ({
      join(_token, _profile, _serverId, _secret, _publicKey, callback) {
        callback(null);
      },
    }),
    botFactory: () => {
      const fixture = createFakeMineflayerBot();
      fixtures.push(fixture);
      setTimeout(() => {
        fixture.bot.emit("login");
        fixture.bot.emit("spawn");
      }, 10);
      return fixture.bot;
    },
  });
  return { root, service, messages, fixtures };
}

async function enableMcp(service: AppService) {
  const port = await getFreePort();
  const token = generateMcpAuthToken();
  const result = await service.updatePreferences({
    ...service.getPreferences(),
    mcp: { enabled: true, port, authToken: token },
  });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.message);
  return { url: result.data.mcpStatus.url!, token };
}

async function connectClient(url: string, token: string) {
  const client = new Client({ name: "cheese-mcp-activity-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    authProvider: { token: async () => token },
  });
  await client.connect(transport);
  return client;
}

function usageMessages(messages: OutboundMessage[]) {
  return messages
    .filter(
      (message): message is Extract<OutboundMessage, { type: "mcpUsageChanged" }> =>
        message.type === "mcpUsageChanged",
    )
    .map((message) => message.payload.usage);
}

function botMessages(messages: OutboundMessage[]) {
  return messages
    .filter(
      (message): message is Extract<OutboundMessage, { type: "botsChanged" }> =>
        message.type === "botsChanged",
    )
    .map((message) => message.payload.snapshot);
}

describe("McpUsageTracker", () => {
  test("tracks active and completed calls with durations, errors, bounds, and reset", () => {
    let clock = 1_000;
    const snapshots: ReturnType<McpUsageTracker["snapshot"]>[] = [];
    const tracker = new McpUsageTracker({
      now: () => clock,
      onChange: (snapshot) => snapshots.push(snapshot),
    });

    const request = tracker.beginRequest();
    expect(tracker.snapshot()).toMatchObject({
      requests: 1,
      activeRequests: 1,
      lastRequestAt: 1_000,
    });
    clock = 1_010;
    request.finish("ok");
    expect(tracker.snapshot()).toMatchObject({
      requests: 1,
      activeRequests: 0,
      failedRequests: 0,
    });

    const call = tracker.beginCall("tool", "get_overview");
    expect(tracker.snapshot().recent[0]).toMatchObject({
      kind: "tool",
      name: "get_overview",
      status: "running",
      startedAt: 1_010,
      durationMs: null,
    });
    expect(tracker.snapshot().activeCalls).toBe(1);
    clock = 1_042;
    call.finish("error", "  something broke  ");
    expect(tracker.snapshot()).toMatchObject({
      calls: 1,
      activeCalls: 0,
      failedCalls: 1,
      lastCallAt: 1_010,
    });
    expect(tracker.snapshot().recent[0]).toMatchObject({
      status: "error",
      completedAt: 1_042,
      durationMs: 32,
      error: "something broke",
    });
    expect(tracker.snapshot().byName["tool:get_overview"]).toEqual({
      calls: 1,
      errors: 1,
      lastCalledAt: 1_010,
      lastDurationMs: 32,
    });
    // Finishing twice is a no-op.
    call.finish("ok");
    expect(tracker.snapshot().failedCalls).toBe(1);

    tracker.recordRejectedRequest();
    expect(tracker.snapshot()).toMatchObject({
      rejectedRequests: 1,
      lastRequestAt: 1_042,
    });

    for (let index = 0; index < MCP_USAGE_RECENT_LIMIT + 5; index += 1) {
      clock += 1;
      const handle = tracker.beginCall("resource", `item-${index}`);
      handle.finish("ok");
    }
    const bounded = tracker.snapshot();
    expect(bounded.recent).toHaveLength(MCP_USAGE_RECENT_LIMIT);
    expect(bounded.calls).toBe(1 + MCP_USAGE_RECENT_LIMIT + 5);
    expect(snapshots.length).toBeGreaterThan(0);

    const lateCall = tracker.beginCall("tool", "late_finish");
    tracker.reset();
    expect(tracker.snapshot()).toEqual(createDefaultMcpUsage());
    clock += 5;
    lateCall.finish("error", "ignored after reset");
    expect(tracker.snapshot()).toEqual(createDefaultMcpUsage());
  });
});

describe("live MCP and bot synchronization", () => {
  test("publishes live MCP request and call usage and resets when stopped", async () => {
    const { service, messages } = setupApp();
    const { url, token } = await enableMcp(service);
    const client = await connectClient(url, token);
    try {
      await client.listTools();
      await client.callTool({ name: "get_overview", arguments: {} });
      await waitUntil(
        () =>
          service
            .getMcpUsage()
            .recent.some((entry) => entry.name === "get_overview" && entry.status === "ok"),
        4000,
        "get_overview usage",
      );

      let usage = service.getMcpUsage();
      expect(usage.requests).toBeGreaterThanOrEqual(2);
      expect(usage.calls).toBeGreaterThanOrEqual(1);
      expect(usage.failedCalls).toBe(0);
      expect(usage.recent.find((entry) => entry.name === "get_overview")).toMatchObject({
        kind: "tool",
        status: "ok",
        error: null,
      });
      expect(usage.byName["tool:get_overview"]?.calls).toBe(1);

      const emitted = usageMessages(messages);
      expect(
        emitted.some((snapshot) =>
          snapshot.recent.some(
            (entry) => entry.name === "get_overview" && entry.status === "running",
          ),
        ),
      ).toBe(true);
      expect(
        emitted.some((snapshot) =>
          snapshot.recent.some((entry) => entry.name === "get_overview" && entry.status === "ok"),
        ),
      ).toBe(true);
      expect(service.getBootstrap().mcpUsage.calls).toBeGreaterThanOrEqual(1);

      await client.readResource({ uri: "cheese://overview" });
      await client.getPrompt({
        name: "find_and_export",
        arguments: { query: "packet:keep_alive" },
      });
      await waitUntil(
        () =>
          service.getMcpUsage().byName["prompt:find_and_export"]?.calls === 1 &&
          service.getMcpUsage().byName["resource:overview"]?.calls === 1,
        4000,
        "resource and prompt usage",
      );

      const failed = await client.callTool({
        name: "bot_chat",
        arguments: { message: "hello" },
      });
      expect(failed.isError).toBe(true);
      usage = service.getMcpUsage();
      expect(usage.failedCalls).toBe(1);
      expect(usage.recent[0]).toMatchObject({
        kind: "tool",
        name: "bot_chat",
        status: "error",
      });
      expect(usage.recent[0]?.error).toContain("No Mineflayer bot");

      const rejected = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      expect(rejected.status).toBe(401);
      expect(service.getMcpUsage().rejectedRequests).toBeGreaterThanOrEqual(1);

      const disabled = await service.updatePreferences({
        ...service.getPreferences(),
        mcp: { ...service.getPreferences().mcp, enabled: false },
      });
      expect(disabled.ok).toBe(true);
      expect(service.getMcpUsage()).toEqual(createDefaultMcpUsage());
      expect(usageMessages(messages).at(-1)).toEqual(createDefaultMcpUsage());
    } finally {
      await client.close();
      await service.dispose();
    }
  });

  test("streams bot state and actions live and keeps recent activity after disconnect", async () => {
    const { service, messages } = setupApp();
    const { url, token } = await enableMcp(service);
    const client = await connectClient(url, token);
    try {
      expect(service.getBootstrap().bots).toMatchObject({
        total: 0,
        active: 0,
        ready: 0,
        bots: [],
        recentActivity: [],
      });

      const launched = await client.callTool({
        name: "launch_bot",
        arguments: {
          host: "127.0.0.1",
          port: 25565,
          username: "LiveBot",
          version: "1.21.4",
          label: "Live probe",
        },
      });
      expect(launched.isError).not.toBe(true);
      await waitUntil(
        () =>
          botMessages(messages).some(
            (snapshot) =>
              snapshot.ready === 1 &&
              snapshot.bots[0]?.state === "ready" &&
              snapshot.recentActivity.some((entry) => entry.kind === "state"),
          ),
        4000,
        "live ready bot snapshot",
      );
      const readySnapshot = botMessages(messages).find((snapshot) => snapshot.ready === 1);
      expect(readySnapshot?.bots[0]).toMatchObject({
        username: "LiveBot",
        label: "Live probe",
        state: "ready",
        health: 17,
        food: 15,
      });
      expect(readySnapshot?.recentActivity.map((entry) => entry.kind)).toEqual(
        expect.arrayContaining(["launch", "state"]),
      );
      expect(service.getBootstrap().bots.recentActivity[0]?.kind).toBe("state");

      const chat = await client.callTool({
        name: "bot_chat",
        arguments: { message: "hello from live sync" },
      });
      expect(chat.isError).not.toBe(true);
      const control = await client.callTool({
        name: "bot_control",
        arguments: { control: "forward", state: true, duration_ms: 500 },
      });
      expect(control.isError).not.toBe(true);
      await waitUntil(
        () =>
          botMessages(messages).some(
            (snapshot) =>
              snapshot.recentActivity.some((entry) =>
                entry.message.includes("hello from live sync"),
              ) && snapshot.recentActivity.some((entry) => entry.message.includes("Held forward")),
          ),
        4000,
        "bot action snapshots",
      );

      const introspected = await client.callTool({ name: "list_bots", arguments: {} });
      expect(introspected.isError).not.toBe(true);
      const introspectedText = introspected.content.find((entry) => entry.type === "text");
      const listed = JSON.parse(
        introspectedText && introspectedText.type === "text" ? introspectedText.text : "{}",
      ) as { recentActivity?: Array<{ message: string }> };
      expect(listed.recentActivity?.some((entry) => entry.message.includes("Held forward"))).toBe(
        true,
      );

      const disconnected = await client.callTool({ name: "disconnect_bot", arguments: {} });
      expect(disconnected.isError).not.toBe(true);
      await waitUntil(
        () => service.getBootstrap().bots.total === 0,
        4000,
        "bot removed from snapshot",
      );
      const after = service.getBootstrap().bots;
      expect(after).toMatchObject({ total: 0, active: 0, ready: 0, bots: [] });
      expect(after.recentActivity.some((entry) => entry.kind === "disconnect")).toBe(true);
      expect(botMessages(messages).at(-1)).toMatchObject({ total: 0, bots: [] });
    } finally {
      await client.close();
      await service.dispose();
    }
  });
});
