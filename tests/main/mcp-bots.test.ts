// WebStorm's ES6UnusedImports false-positives on `test` when a literal contains the word "test".
//noinspection ES6UnusedImports
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { generateMcpAuthToken } from "@shared/settings/mcp";
import { PNG } from "pngjs";
import { AppService, type AppServiceOptions } from "@/main/app/AppService";
import {
  chatComponent,
  createFakeMineflayerBot,
  emitSampleHudEvents,
  type FakeBotFixture,
} from "../support/botFixtures";
import { delay, getFreePort, makeTempDir } from "../support/helpers";
import { registerTestResources } from "../support/testResources";

const { cleanups } = registerTestResources();

interface SetupOptions {
  withExtraEntities?: boolean;
  fixtureVersion?: string;
  mode?: "auto-spawn" | "manual" | "fail";
  bedrockSamplesPath?: string | null;
}

function setupApp(options: SetupOptions = {}) {
  const root = makeTempDir("mcp-bots");
  cleanups.push(root);
  const dataDir = join(root, "data");
  const downloadsDir = join(root, "downloads");
  const fixtures: FakeBotFixture[] = [];
  const capturedOptions: Array<Record<string, unknown>> = [];
  let nextMode = options.mode ?? "auto-spawn";

  const appOptions: AppServiceOptions = {
    dataDir,
    downloadsDir,
    emit: () => undefined,
    configWatchIntervalMs: 0,
    joinServerFactory: () => ({
      join(_token, _profile, _serverId, _secret, _publicKey, callback) {
        callback(null);
      },
    }),
    botFactory: (launchOptions) => {
      capturedOptions.push(launchOptions);
      const fixture = createFakeMineflayerBot({
        withExtraEntities: options.withExtraEntities ?? false,
        version: options.fixtureVersion ?? "1.21.4",
      });
      fixtures.push(fixture);
      if (nextMode === "auto-spawn") {
        setTimeout(() => {
          fixture.bot.emit("login");
          fixture.bot.emit("spawn");
        }, 15);
      } else if (nextMode === "fail") {
        setTimeout(() => {
          fixture.bot.emit("error", new Error("connect ECONNREFUSED 127.0.0.1:25565"));
          fixture.bot.emit("end", "socketClosed");
        }, 15);
      }
      return fixture.bot;
    },
    ...(options.bedrockSamplesPath !== undefined
      ? { botRenderAssetsPath: options.bedrockSamplesPath }
      : {}),
  };
  const service = new AppService(appOptions);
  return {
    root,
    dataDir,
    downloadsDir,
    fixtures,
    capturedOptions,
    service,
    setMode(mode: SetupOptions["mode"]) {
      nextMode = mode ?? "auto-spawn";
    },
  };
}

async function enableMcp(service: AppService, port: number, token: string) {
  const result = await service.updatePreferences({
    ...service.getPreferences(),
    mcp: { enabled: true, port, authToken: token },
  });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.message);
  return result.data.mcpStatus.url!;
}

async function connectClient(url: string, token: string) {
  const client = new Client({ name: "cheese-mcp-bots-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    authProvider: { token: async () => token },
  });
  await client.connect(transport);
  return { client, transport };
}

function toolText(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const block = result.content.find((entry) => entry.type === "text");
  if (block?.type !== "text") throw new Error("Tool result had no text block");
  return block.text;
}

function errorCode(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const parsed = JSON.parse(toolText(result)) as { error?: { code?: string } };
  return parsed.error?.code ?? "";
}

async function callTool<T = Record<string, any>>(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(`Tool ${name} failed: ${toolText(result)}`);
  return JSON.parse(toolText(result)) as T;
}

function decodePngBlock(result: Awaited<ReturnType<Client["callTool"]>>) {
  const imageBlock = result.content.find((entry) => entry.type === "image");
  if (imageBlock?.type !== "image") throw new Error("Tool result had no image block");
  expect(imageBlock.mimeType).toBe("image/png");
  const imageBytes = Buffer.from(imageBlock.data, "base64");
  expect(imageBytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  const png = PNG.sync.read(imageBytes);
  const textBlock = result.content.find((entry) => entry.type === "text");
  if (textBlock?.type !== "text") throw new Error("Tool result had no metadata text block");
  return { imageBytes, png, metadata: JSON.parse(textBlock.text) as Record<string, any> };
}

describe("MCP Mineflayer bot tools", () => {
  test("launches a bot, exposes HUD state, drives it, renders images, and disconnects", async () => {
    const { downloadsDir, fixtures, service } = setupApp();
    const port = await getFreePort();
    const token = generateMcpAuthToken();
    const url = await enableMcp(service, port, token);
    const { client } = await connectClient(url, token);
    try {
      const tools = await client.listTools();
      const names = tools.tools.map((tool) => tool.name);
      expect(names).not.toContain("list_bots");
      const botOnlyTools = ["launch_bot", "disconnect_bot"];
      const sharedActionTools = [
        "chat",
        "look",
        "control",
        "walk_to",
        "follow",
        "stop",
        "click_slot",
        "close_window",
        "select_slot",
        "use_item",
        "interact_block",
        "place_block",
        "break_block",
        "attack_entity",
        "interact_entity",
        "respawn",
        "send_packet",
        "send_unsafe_packet",
      ];
      const sharedStateTools = [
        "get_state",
        "get_hud",
        "get_position",
        "get_window",
        "get_inventory",
        "get_scoreboard",
        "get_chat",
        "get_tab_list",
        "get_entities",
        "get_entity",
        "get_block",
        "find_blocks",
        "get_session_packets",
        "get_syntax_packet",
        "wait_for_packet",
        "wait_for_chat",
        "wait_for_window",
        "wait_for_scoreboard",
        "wait_for_entity",
        "wait_for_block",
        "get_render_info",
        "install_render_assets",
        "screenshot",
        "panorama",
      ];
      for (const expected of [...botOnlyTools, ...sharedActionTools, ...sharedStateTools]) {
        expect(names).toContain(expected);
      }
      for (const removed of [
        "get_bot_state",
        "get_session_state",
        "get_bot_hud",
        "get_session_hud",
        "get_bot_render_info",
        "install_bot_render_assets",
        "bot_screenshot",
        "session_screenshot",
        "bot_panorama",
        "session_panorama",
        "bot_chat",
        "bot_look",
        "bot_control",
        "bot_walk_to",
        "bot_follow",
        "bot_stop",
        "bot_click_slot",
        "bot_select_slot",
        "bot_close_window",
        "send_session_packet",
      ]) {
        expect(names).not.toContain(removed);
      }
      const stateTool = tools.tools.find((tool) => tool.name === "get_state");
      expect(stateTool?.annotations?.readOnlyHint).toBe(true);
      const chatTool = tools.tools.find((tool) => tool.name === "chat");
      expect(chatTool?.annotations?.readOnlyHint).toBe(false);
      const walkTool = tools.tools.find((tool) => tool.name === "walk_to");
      expect(walkTool?.annotations?.readOnlyHint).toBe(false);
      expect(walkTool?.annotations?.destructiveHint).toBe(false);

      const inactiveState = await callTool<{
        source: string | null;
        active: boolean;
        hud: unknown;
      }>(client, "get_state", {});
      expect(inactiveState).toMatchObject({ source: null, active: false, hud: null });

      const idleRenderInfo = await callTool<{ engine: { id: string } }>(client, "get_render_info");
      expect(idleRenderInfo.engine.id).toBe("raster");

      const launched = await callTool<{
        bot: { id: string; state: string; version: string; connected: boolean; spawned: boolean };
        timedOut: boolean;
      }>(client, "launch_bot", {
        host: "127.0.0.1",
        port: 25565,
        username: "ProbeBot",
        version: "1.21.4",
        label: "Probe",
      });
      expect(launched.bot).toMatchObject({
        state: "ready",
        version: "1.21.4",
        connected: true,
        spawned: true,
      });
      expect(launched.timedOut).toBe(false);
      expect(fixtures[0]?.bot.listenerCount("spawn")).toBeGreaterThan(0);

      const fixture = fixtures[0]!;
      emitSampleHudEvents(fixture.bot);

      const listed = service.getBotsSnapshot();
      expect(listed).toMatchObject({ total: 1, active: 1, ready: 1 });
      expect(listed.bots[0]).toMatchObject({ label: "Probe" });

      const snapshot = await callTool<{
        source: string;
        active: boolean;
        ready: boolean;
        bot: { state: string };
        hud: {
          armor: number;
          health: number;
          bossBars: Array<{ title: string; color: string }>;
          scoreboard: { sidebar: { items: Array<{ displayName: string }> } };
          chat: Array<{ text: string; motd: string }>;
          actionBar: { text: string };
          title: { title: string; subtitle: string };
          hotbar: Array<{ name: string } | null>;
          menu: { slots: unknown[] } | null;
          tabList: { players: Array<{ name: string }> };
          effects: Array<{ name: string }>;
        };
        controls: string[];
        render: { engine: string; assetsReady: boolean };
      }>(client, "get_state", {});
      expect(snapshot).toMatchObject({ source: "bot", active: true, ready: true });
      expect(snapshot.bot).toMatchObject({ state: "ready" });
      expect(snapshot.hud.armor).toBe(19);
      expect(snapshot.hud.health).toBe(17);
      expect(snapshot.hud.bossBars[0]).toMatchObject({ color: "pink" });
      expect(snapshot.hud.scoreboard.sidebar.items[0]?.displayName).toBe("Kills");
      expect(snapshot.hud.chat[0]?.text).toBe("<Alice> Hello from packets!");
      expect(snapshot.hud.chat[0]?.motd).toContain("\u00a7aAlice");
      expect(snapshot.hud.actionBar.text).toBe("Mana 80/100");
      expect(snapshot.hud.title).toMatchObject({ title: "Welcome!", subtitle: "Season 2" });
      expect(snapshot.hud.hotbar[0]?.name).toBe("diamond_sword");
      expect(snapshot.hud.menu?.slots).toHaveLength(63);
      expect(snapshot.hud.tabList.players).toHaveLength(3);
      expect(snapshot.hud.effects.length).toBe(2);
      expect(snapshot.render.engine).toBe("raster");

      const hud = await callTool<{
        hud: { scoreboard: { sidebar: { title: string } } };
      }>(client, "get_hud", {});
      expect(hud.hud.scoreboard.sidebar.title).toBe("CHEESE SMP");

      const position = await callTool<{
        source: string;
        username: string;
        position: { x: number; y: number; z: number };
        rotation: { yawDegrees: number };
        dimension: string;
        blockPosition: { x: number; y: number; z: number };
        chunk: { x: number; z: number };
        facing: string;
      }>(client, "get_position");
      expect(position).toMatchObject({
        source: "bot",
        username: "ProbeBot",
        position: { x: 8.5, y: 64, z: 10.5 },
        dimension: "overworld",
        blockPosition: { x: 8, y: 64, z: 10 },
        chunk: { x: 0, z: 0 },
        facing: "north",
      });
      expect(position.rotation.yawDegrees).toBeCloseTo(8.59, 1);

      const window = await callTool<{
        source: string;
        open: boolean;
        window: {
          id: number;
          title: string;
          slots: Array<{ slot: number; name: string } | null>;
          cursorItem: unknown;
        };
        matches: Array<{ slot: number; name: string }>;
      }>(client, "get_window", { item: "diamond" });
      expect(window).toMatchObject({
        source: "bot",
        open: true,
        window: { id: 1, title: "Supply Chest" },
      });
      expect(window.window.slots).toHaveLength(63);
      expect(window.window.cursorItem).toBeNull();
      expect(window.matches).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ slot: 0, name: "diamond" }),
          expect.objectContaining({ slot: 36, name: "diamond_sword" }),
        ]),
      );

      const compactWindow = await callTool<{
        window: { slots: Array<{ name: string } | null> };
      }>(client, "get_window", { include_empty: false });
      expect(compactWindow.window.slots.every((entry) => entry !== null)).toBe(true);
      expect(compactWindow.window.slots.length).toBeLessThan(63);

      const inventory = await callTool<{
        source: string;
        selectedSlot: number;
        heldItem: { name: string } | null;
        cursorItem: unknown;
        offhand: { name: string } | null;
        armor: { helmet: { name: string } | null };
        slots: Array<unknown>;
        hotbar: Array<{ name: string } | null>;
        matches: Array<{ slot: number; name: string }>;
      }>(client, "get_inventory", { item: "diamond" });
      expect(inventory).toMatchObject({
        source: "bot",
        selectedSlot: 2,
        heldItem: { name: "oak_planks" },
        cursorItem: null,
        offhand: { name: "shield" },
        armor: { helmet: { name: "diamond_helmet" } },
      });
      expect(inventory.slots).toHaveLength(46);
      expect(inventory.hotbar).toHaveLength(9);
      expect(inventory.matches.map((entry) => entry.slot)).toEqual(
        expect.arrayContaining([5, 6, 8, 36]),
      );

      const scoreboard = await callTool<{
        source: string;
        present: string[];
        scoreboard: {
          sidebar: { title: string; items: Array<{ displayName: string; value: number }> };
          list: unknown;
          belowName: unknown;
        };
      }>(client, "get_scoreboard");
      expect(scoreboard).toMatchObject({
        source: "bot",
        present: ["sidebar"],
        scoreboard: { sidebar: { title: "CHEESE SMP" }, list: null, belowName: null },
      });
      expect(scoreboard.scoreboard.sidebar.items).toEqual(
        expect.arrayContaining([expect.objectContaining({ displayName: "Kills", value: 12 })]),
      );

      const invalidRegex = await client.callTool({
        name: "get_chat",
        arguments: { regex: "[" },
      });
      expect(invalidRegex.isError).toBe(true);
      expect(errorCode(invalidRegex)).toBe("invalid_regex");

      const chatState = await callTool<{
        source: string;
        latestId: number;
        total: number;
        messages: Array<{ id: number; text: string; sender: string | null }>;
        actionBar: { text: string };
        title: { title: string; subtitle: string };
      }>(client, "get_chat", { sender: "Alice", contains: "Hello" });
      expect(chatState).toMatchObject({
        source: "bot",
        total: 1,
        actionBar: { text: "Mana 80/100" },
        title: { title: "Welcome!", subtitle: "Season 2" },
      });
      expect(chatState.messages[0]).toMatchObject({
        sender: "Alice",
        text: "<Alice> Hello from packets!",
      });
      expect(chatState.latestId).toBeGreaterThan(0);

      const tabList = await callTool<{
        tabList: { header: string; players: Array<{ name: string }> };
      }>(client, "get_tab_list");
      expect(tabList.tabList.header).toBe("CHEESE SMP");
      expect(tabList.tabList.players.map((player) => player.name)).toEqual([
        "Alice",
        "Bob",
        "ProbeBot",
      ]);

      fixture.bot.entities[2] = {
        id: 2,
        name: "zombie",
        type: "mob",
        position: { x: 10.5, y: 64, z: 5.5 },
        yaw: 0,
        pitch: 0,
        height: 1.95,
        width: 0.6,
      };
      fixture.bot.entities[3] = {
        id: 3,
        name: "player",
        type: "player",
        username: "Alice",
        position: { x: 6.5, y: 64, z: 6.5 },
        yaw: 0,
        pitch: 0,
        height: 1.8,
        width: 0.6,
      };
      const entities = await callTool<{
        source: string;
        total: number;
        entities: Array<{ id: number; name: string; username: string | null }>;
      }>(client, "get_entities", { username: "Alice" });
      expect(entities).toMatchObject({ source: "bot", total: 1 });
      expect(entities.entities[0]).toMatchObject({ id: 3, username: "Alice" });
      delete fixture.bot.entities[2];
      delete fixture.bot.entities[3];

      const existingWindow = await callTool<{
        found: boolean;
        timedOut: boolean;
        alreadyMatched: boolean;
        window: { title: string };
      }>(client, "wait_for_window", { title: "Supply Chest", timeout_ms: 1000 });
      expect(existingWindow).toMatchObject({
        found: true,
        timedOut: false,
        alreadyMatched: true,
      });
      expect(existingWindow.window.title).toBe("Supply Chest");

      const originalWindowTitle = fixture.bot.currentWindow.title;
      const changedWindowPromise = callTool<{
        found: boolean;
        timedOut: boolean;
        alreadyMatched: boolean;
        window: { title: string } | null;
      }>(client, "wait_for_window", {
        expect: "changed",
        title: "Reward",
        timeout_ms: 3000,
      });
      await delay(150);
      fixture.bot.currentWindow.title = chatComponent("Reward Chest");
      const changedWindow = await changedWindowPromise;
      expect(changedWindow).toMatchObject({
        found: true,
        timedOut: false,
        alreadyMatched: false,
        window: { title: "Reward Chest" },
      });
      fixture.bot.currentWindow.title = originalWindowTitle;

      const existingScoreboard = await callTool<{
        found: boolean;
        timedOut: boolean;
        alreadyMatched: boolean;
        matching: Array<{ position: string; scoreboard: { title: string } }>;
      }>(client, "wait_for_scoreboard", {
        position: "sidebar",
        title: "CHEESE",
        timeout_ms: 1000,
      });
      expect(existingScoreboard).toMatchObject({
        found: true,
        timedOut: false,
        alreadyMatched: true,
      });
      expect(existingScoreboard.matching[0]).toMatchObject({
        position: "sidebar",
        scoreboard: { title: "CHEESE SMP" },
      });

      const existingChat = await callTool<{
        found: boolean;
        alreadyMatched: boolean;
        messages: Array<{ text: string }>;
      }>(client, "wait_for_chat", {
        contains: "Server restart",
        include_existing: true,
        timeout_ms: 1000,
      });
      expect(existingChat).toMatchObject({ found: true, alreadyMatched: true });
      expect(existingChat.messages[0]?.text).toBe("Server restart in 5 minutes");

      const chatAfterId = await callTool<{
        found: boolean;
        alreadyMatched: boolean;
        messages: Array<{ text: string }>;
      }>(client, "wait_for_chat", {
        after_id: 0,
        contains: "Hello from packets",
        timeout_ms: 1000,
      });
      expect(chatAfterId).toMatchObject({ found: true, alreadyMatched: true });
      expect(chatAfterId.messages[0]?.text).toBe("<Alice> Hello from packets!");

      const oldChatIgnored = await callTool<{
        found: boolean;
        timedOut: boolean;
        alreadyMatched: boolean;
        messages: unknown[];
      }>(client, "wait_for_chat", {
        contains: "Server restart",
        timeout_ms: 80,
      });
      expect(oldChatIgnored).toMatchObject({
        found: false,
        timedOut: true,
        alreadyMatched: false,
        messages: [],
      });

      const freshChatPromise = callTool<{
        found: boolean;
        timedOut: boolean;
        messages: Array<{ text: string; sender: string | null }>;
      }>(client, "wait_for_chat", {
        contains: "Fresh chat",
        sender: "Alice",
        timeout_ms: 3000,
      });
      await delay(150);
      fixture.bot.emit("message", chatComponent("Fresh chat from server"), "chat", "Alice", true);
      const freshChat = await freshChatPromise;
      expect(freshChat).toMatchObject({ found: true, timedOut: false });
      expect(freshChat.messages[0]).toMatchObject({
        sender: "Alice",
        text: "Fresh chat from server",
      });

      const chatTimeout = await callTool<{
        found: boolean;
        timedOut: boolean;
        packets: unknown[];
      }>(client, "wait_for_packet", {
        name: "never_sent_packet",
        timeout_ms: 80,
      });
      expect(chatTimeout).toMatchObject({ found: false, timedOut: true, packets: [] });

      const freshPacketPromise = callTool<{
        found: boolean;
        packets: Array<{ name: string; direction: string; data: { text?: string } }>;
      }>(client, "wait_for_packet", {
        name: "system_chat",
        direction: "incoming",
        contains: "Waited",
        timeout_ms: 3000,
      });
      await delay(150);
      fixture.bot._client.emit(
        "packet",
        { content: { text: "Waited bot packet" }, text: "Waited bot packet" },
        { name: "system_chat", state: "play" },
      );
      const freshPacket = await freshPacketPromise;
      expect(freshPacket.found).toBe(true);
      expect(freshPacket.packets[0]).toMatchObject({
        name: "system_chat",
        direction: "incoming",
      });
      expect(freshPacket.packets[0]?.data.text).toContain("Waited bot packet");

      fixture.bot._client.write("system_chat", { content: { text: "Lookback packet" } });
      const lookbackPacket = await callTool<{
        found: boolean;
        packets: Array<{ name: string; sequence: number }>;
      }>(client, "wait_for_packet", {
        name: "system_chat",
        contains: "Lookback",
        lookback_ms: 5000,
        timeout_ms: 500,
      });
      expect(lookbackPacket.found).toBe(true);
      expect(lookbackPacket.packets[0]?.name).toBe("system_chat");
      expect(lookbackPacket.packets[0]?.sequence).toBeGreaterThan(0);

      const info = await callTool<{
        engine: { id: string; library: string };
        entities: {
          nametags: boolean;
          displayEntities: string[];
          physicsEntities: string[];
          customRenderers: string[];
        };
        hud: { features: string[] };
        assets: { path: string; ready: boolean; hint: string };
        supportedBotVersions: string[];
        defaultBotVersion: string;
      }>(client, "get_render_info");
      expect(info.engine).toMatchObject({
        id: "raster",
        library: "mineflayer-headless-render",
        packetDerived: true,
        requiresMinecraftClient: false,
        requiresNativeCanvas: false,
      });
      const featureText = info.hud.features.join(" | ");
      for (const feature of [
        "scoreboard",
        "chat",
        "boss bars",
        "hotbar",
        "container/inventory menus",
      ]) {
        expect(featureText).toContain(feature);
      }
      expect(info.entities.nametags).toBe(true);
      expect(info.entities.displayEntities).toEqual([
        "block_display",
        "item_display",
        "text_display",
      ]);
      expect(info.entities.physicsEntities).toEqual(
        expect.arrayContaining(["falling_block", "tnt", "item", "arrow", "fireball"]),
      );
      expect(info.entities.customRenderers).toEqual(
        expect.arrayContaining(["falling_block", "text_display", "tnt", "experience_orb"]),
      );
      expect(info.supportedBotVersions).toContain("1.21.4");
      expect(info.assets.path.length).toBeGreaterThan(0);
      expect(info.assets.hint).toContain("bedrock-samples");

      const chat = await callTool<{ message: string; whisperTo: string | null }>(client, "chat", {
        message: "Hello from Cheese",
      });
      expect(chat).toMatchObject({ message: "Hello from Cheese", whisperTo: null });
      expect(fixture.sent).toContain("Hello from Cheese");
      await callTool(client, "chat", { message: "secret", whisper_to: "Alice" });
      expect(fixture.sent).toContain("/tell Alice secret");

      const selected = await callTool<{
        source: string;
        username: string;
        selectedSlot: number;
        heldItem: { name: string } | null;
      }>(client, "select_slot", { slot: 4 });
      expect(selected).toMatchObject({
        source: "bot",
        username: "ProbeBot",
        selectedSlot: 4,
        heldItem: { name: "ender_pearl" },
      });
      expect(fixture.bot.quickBarSlot).toBe(4);
      const afterSelect = await callTool<{
        hud: { selectedSlot: number; heldItem: { name: string } };
      }>(client, "get_hud", {});
      expect(afterSelect.hud).toMatchObject({
        selectedSlot: 4,
        heldItem: { name: "ender_pearl" },
      });

      const sessionPackets = await callTool<{
        source: string;
        total: number;
        packets: Array<{ name: string; direction: string; data?: { message?: string } }>;
      }>(client, "get_session_packets", {
        name: "chat_message",
        direction: "outgoing",
        order: "oldest",
      });
      expect(sessionPackets.source).toBe("bot");
      expect(sessionPackets.total).toBeGreaterThanOrEqual(1);
      expect(sessionPackets.packets[0]).toMatchObject({
        name: "chat_message",
        direction: "outgoing",
      });
      expect(sessionPackets.packets[0]?.data?.message).toBe("Hello from Cheese");

      const selectedPacket = await callTool<{
        packets: Array<{ name: string; data?: { slotId?: number } }>;
      }>(client, "get_session_packets", {
        name: "held_item_slot",
        direction: "outgoing",
        order: "newest",
      });
      expect(selectedPacket.packets[0]?.data?.slotId).toBe(4);

      const looked = await callTool<{ rotation: { yawDegrees: number; pitchDegrees: number } }>(
        client,
        "look",
        { look_at: { x: 8.5, y: 65.62, z: 0 } },
      );
      expect(Math.abs(looked.rotation.yawDegrees)).toBeLessThan(0.01);
      expect(Math.abs(looked.rotation.pitchDegrees)).toBeLessThan(0.01);

      const controlled = await callTool<{ controls: string[] }>(client, "control", {
        control: "forward",
        state: true,
      });
      expect(controlled.controls).toEqual(["forward"]);
      expect(fixture.controlStates.forward).toBe(true);
      const released = await callTool<{ controls: string[] }>(client, "control", {
        control: "forward",
        state: false,
      });
      expect(released.controls).toEqual([]);
      expect(fixture.controlStates.forward).toBe(false);

      const unavailableNavigation = await client.callTool({
        name: "walk_to",
        arguments: { x: 6, y: 64, z: 8 },
      });
      expect(unavailableNavigation.isError).toBe(true);
      expect(errorCode(unavailableNavigation)).toBe("bot_navigation_unavailable");

      const clicked = await callTool<{ clicked: boolean; menu: { slots: unknown[] } }>(
        client,
        "click_slot",
        { slot: 0, mouse_button: 0, mode: 0 },
      );
      expect(clicked.clicked).toBe(true);
      expect(clicked.menu.slots).toHaveLength(63);
      expect(fixture.clickedSlots).toEqual([{ slot: 0, mouseButton: 0, mode: 0 }]);
      const closed = await callTool<{ closed: boolean }>(client, "close_window", {});
      expect(closed.closed).toBe(true);
      expect(fixture.closedWindows).toEqual([1]);
      const afterClose = await callTool<{ hud: { menu: unknown } }>(client, "get_hud", {});
      expect(afterClose.hud.menu).toBeNull();

      const screenshotRaw = await client.callTool({
        name: "screenshot",
        arguments: { width: 640, height: 360, include_hud: true },
      });
      expect(screenshotRaw.isError).not.toBe(true);
      const screenshot = decodePngBlock(screenshotRaw);
      expect(screenshot.png.width).toBe(640);
      expect(screenshot.png.height).toBe(360);
      expect(screenshot.metadata).toMatchObject({
        username: "ProbeBot",
        width: 640,
        height: 360,
        format: "png",
        mimeType: "image/png",
        savedTo: null,
      });
      expect(screenshot.metadata.hud.surfaces).toEqual(
        expect.arrayContaining([
          "title",
          "bossBars",
          "scoreboard",
          "effects",
          "actionBar",
          "chat",
          "crosshair",
          "hotbar",
          "statusBars",
        ]),
      );
      expect(screenshot.metadata.entities).toMatchObject({
        included: true,
        rendered: 0,
        nametags: 0,
        displayEntities: 0,
        physicsEntities: 0,
        proxies: 0,
        textDisplays: 0,
      });
      expect(screenshot.metadata.bytes).toBe(screenshot.imageBytes.length);
      expect(screenshot.metadata.rotation.yawDegrees).toBeCloseTo(0, 1);

      // Packet metadata-driven entities (falling block + all-mode nametag) flow through MCP too.
      const entityPosition = fixture.bot.entity.position.clone();
      entityPosition.x = 8.5;
      entityPosition.y = 64;
      entityPosition.z = 7;
      fixture.bot.entities[50] = {
        id: 50,
        name: "falling_block",
        type: "other",
        position: entityPosition,
        yaw: 0,
        pitch: 0,
        width: 0.98,
        height: 0.98,
        objectData: fixture.bot.registry.blocksByName.gravel.defaultState,
        metadata: {},
      };
      const labeledRaw = await client.callTool({
        name: "screenshot",
        arguments: { width: 320, height: 180, include_hud: false, nametags: "all" },
      });
      expect(labeledRaw.isError).not.toBe(true);
      const labeled = decodePngBlock(labeledRaw);
      expect(labeled.metadata.entities).toMatchObject({
        included: true,
        rendered: 1,
        physicsEntities: 1,
      });
      expect(labeled.metadata.entities.nametags).toBeGreaterThanOrEqual(1);
      delete fixture.bot.entities[50];

      const savedDir = join(downloadsDir, "shots");
      const jpegRaw = await client.callTool({
        name: "screenshot",
        arguments: {
          width: 480,
          height: 270,
          include_hud: false,
          format: "jpeg",
          quality: 80,
          save: true,
          directory: savedDir,
        },
      });
      expect(jpegRaw.isError).not.toBe(true);
      const jpegBlock = jpegRaw.content.find((entry) => entry.type === "image");
      if (jpegBlock?.type !== "image") throw new Error("JPEG result had no image block");
      expect(jpegBlock.mimeType).toBe("image/jpeg");
      const jpegBytes = Buffer.from(jpegBlock.data, "base64");
      expect(jpegBytes.subarray(0, 3).toString("hex")).toBe("ffd8ff");
      const jpegText = jpegRaw.content.find((entry) => entry.type === "text");
      const jpegMeta = JSON.parse(jpegText?.type === "text" ? jpegText.text : "{}") as {
        savedTo: string;
        bytes: number;
        hud: { enabled: boolean; surfaces: string[] };
      };
      expect(jpegMeta.hud).toEqual({ enabled: false, surfaces: [] });
      expect(existsSync(jpegMeta.savedTo)).toBe(true);
      expect(jpegMeta.savedTo.endsWith(".jpg")).toBe(true);
      expect(readFileSync(jpegMeta.savedTo).length).toBe(jpegMeta.bytes);

      const panoramaRaw = await client.callTool({
        name: "panorama",
        arguments: { width: 160, height: 90, faces: 4, include_hud: false },
      });
      expect(panoramaRaw.isError).not.toBe(true);
      const panorama = decodePngBlock(panoramaRaw);
      expect(panorama.png.width).toBe(640);
      expect(panorama.png.height).toBe(90);
      expect(panorama.metadata).toMatchObject({ faceWidth: 160, faceHeight: 90, faces: 4 });

      const resources = await client.listResources();
      expect(resources.resources.map((resource) => resource.uri)).not.toContain("cheese://bots");

      const prompt = await client.getPrompt({
        name: "monitor_session",
        arguments: { goal: "Check the scoreboard" },
      });
      const promptBlock = prompt.messages[0]?.content;
      const promptText = promptBlock?.type === "text" ? promptBlock.text : "";
      expect(promptText).toContain("Check the scoreboard");
      expect(promptText).toContain("get_state");
      expect(promptText).toContain("screenshot");

      const overview = await callTool<{ bots: { total: number; active: number; ready: number } }>(
        client,
        "get_overview",
      );
      expect(overview.bots).toEqual({ total: 1, active: 1, ready: 1 });

      const disconnected = await callTool<{
        disconnected: boolean;
        bot: { state: string };
      }>(client, "disconnect_bot", { reason: "test finished" });
      expect(disconnected.disconnected).toBe(true);
      expect(disconnected.bot.state).toBe("disconnected");
      expect(fixture.quitReasons).toContain("test finished");

      const afterDisconnect = service.getBotsSnapshot();
      expect(afterDisconnect).toMatchObject({ total: 0, bots: [] });
      const missingShot = await client.callTool({
        name: "screenshot",
        arguments: {},
      });
      expect(missingShot.isError).toBe(true);
      expect(errorCode(missingShot)).toBe("session_not_active");
      const missingPosition = await client.callTool({
        name: "get_position",
        arguments: {},
      });
      expect(missingPosition.isError).toBe(true);
      expect(errorCode(missingPosition)).toBe("session_not_active");
      const missingWait = await client.callTool({
        name: "wait_for_packet",
        arguments: { name: "system_chat", timeout_ms: 80 },
      });
      expect(missingWait.isError).toBe(true);
      expect(errorCode(missingWait)).toBe("session_not_active");
    } finally {
      await client.close();
      await service.dispose();
    }
  }, 30_000);

  test("inspects blocks and entities and drives world actions on a bot", async () => {
    const { fixtures, service } = setupApp({ withExtraEntities: true });
    const port = await getFreePort();
    const token = generateMcpAuthToken();
    const url = await enableMcp(service, port, token);
    const { client } = await connectClient(url, token);
    try {
      await callTool(client, "launch_bot", {
        host: "127.0.0.1",
        port: 25565,
        username: "ProbeBot",
        version: "1.21.4",
      });
      const fixture = fixtures[0]!;

      const grass = await callTool<{
        source: string;
        username: string;
        loaded: boolean;
        block: { name: string; position: { x: number; y: number; z: number }; distance: number };
      }>(client, "get_block", { x: 8, y: 63, z: 10 });
      expect(grass).toMatchObject({
        source: "bot",
        username: "ProbeBot",
        loaded: true,
        block: { name: "grass_block", position: { x: 8, y: 63, z: 10 } },
      });
      expect(grass.block.distance).toBeGreaterThan(0);
      const air = await callTool<{ loaded: boolean; block: { name: string } }>(
        client,
        "get_block",
        { x: 8, y: 64, z: 10 },
      );
      expect(air).toMatchObject({ loaded: true, block: { name: "air" } });
      const unloaded = await callTool<{ loaded: boolean; block: null }>(client, "get_block", {
        x: 100,
        y: 64,
        z: 100,
      });
      expect(unloaded).toMatchObject({ loaded: false, block: null });

      const found = await callTool<{
        source: string;
        count: number;
        blocks: Array<{ name: string; displayName: string }>;
      }>(client, "find_blocks", { name: "*oak_log*", max_distance: 16, limit: 3 });
      expect(found.source).toBe("bot");
      expect(found.count).toBe(3);
      expect(found.blocks.every((block) => block.name === "oak_log")).toBe(true);
      const missingBlocks = await callTool<{ count: number; blocks: unknown[] }>(
        client,
        "find_blocks",
        { name: "chest", max_distance: 8, limit: 5 },
      );
      expect(missingBlocks).toMatchObject({ count: 0, blocks: [] });

      const entity = await callTool<{
        source: string;
        found: boolean;
        entity: {
          id: number;
          name: string;
          health: number;
          velocity: { x: number; z: number };
          equipment: {
            heldItem: { name: string } | null;
            helmet: { name: string } | null;
          };
          metadata: unknown;
        };
      }>(client, "get_entity", { entity_id: 2 });
      expect(entity).toMatchObject({
        source: "bot",
        found: true,
        entity: {
          id: 2,
          name: "zombie",
          health: 18,
          velocity: { x: 0.1, z: -0.2 },
          equipment: {
            heldItem: { name: "iron_sword" },
            helmet: { name: "iron_helmet" },
          },
          metadata: [],
        },
      });
      const missingEntity = await callTool<{ found: boolean; entity: null }>(client, "get_entity", {
        entity_id: 999,
      });
      expect(missingEntity).toMatchObject({ found: false, entity: null });

      const used = await callTool<{
        source: string;
        action: string;
        hand: string;
        using: boolean;
        durationMs: number | null;
      }>(client, "use_item", { action: "use" });
      expect(used).toMatchObject({
        source: "bot",
        action: "use",
        hand: "main",
        using: true,
        durationMs: null,
      });
      await callTool(client, "use_item", { action: "use", hand: "offhand", duration_ms: 80 });
      await delay(160);
      expect(fixture.itemUses).toEqual([
        { action: "activate", offhand: false },
        { action: "activate", offhand: true },
        { action: "deactivate", offhand: false },
      ]);
      const released = await callTool<{ action: string; using: boolean }>(client, "use_item", {
        action: "release",
      });
      expect(released).toMatchObject({ action: "release", using: false });

      const interacted = await callTool<{
        source: string;
        interacted: boolean;
        face: string;
        block: { name: string };
      }>(client, "interact_block", { x: 8, y: 63, z: 10, face: "top" });
      expect(interacted).toMatchObject({
        source: "bot",
        interacted: true,
        face: "top",
        block: { name: "grass_block" },
      });
      expect(fixture.interactedBlocks).toHaveLength(1);
      expect(fixture.interactedBlocks[0]?.position).toMatchObject({ x: 8, y: 63, z: 10 });

      await callTool(client, "select_slot", { slot: 2 });
      const placed = await callTool<{
        source: string;
        position: { x: number; y: number; z: number };
        supportPosition: { x: number; y: number; z: number };
        against: string;
        face: string;
        support: { name: string };
        sent: boolean;
      }>(client, "place_block", { x: 8, y: 64, z: 10, against: "bottom" });
      expect(placed).toMatchObject({
        source: "bot",
        position: { x: 8, y: 64, z: 10 },
        supportPosition: { x: 8, y: 63, z: 10 },
        against: "bottom",
        face: "top",
        support: { name: "grass_block" },
        sent: true,
      });
      expect(fixture.placedBlocks).toHaveLength(1);
      expect(fixture.placedBlocks[0]).toMatchObject({
        position: { x: 8, y: 63, z: 10 },
        face: { x: 0, y: 1, z: 0 },
      });

      const broken = await callTool<{
        source: string;
        sent: boolean;
        block: { name: string };
        face: string;
      }>(client, "break_block", { x: 8, y: 63, z: 10 });
      expect(broken).toMatchObject({
        source: "bot",
        sent: true,
        block: { name: "grass_block" },
        face: "top",
      });
      expect(fixture.dugBlocks).toHaveLength(1);
      expect(fixture.dugBlocks[0]).toMatchObject({
        name: "grass_block",
        position: { x: 8, y: 63, z: 10 },
      });

      const attacked = await callTool<{ source: string; entityId: number; sent: boolean }>(
        client,
        "attack_entity",
        { entity_id: 2 },
      );
      expect(attacked).toMatchObject({ source: "bot", entityId: 2, sent: true });
      expect(fixture.attackedEntities).toEqual([2]);
      const entityInteraction = await callTool<{
        source: string;
        entityId: number;
        hand: string;
        sent: boolean;
      }>(client, "interact_entity", { entity_id: 2 });
      expect(entityInteraction).toMatchObject({
        source: "bot",
        entityId: 2,
        hand: "main",
        sent: true,
      });
      expect(fixture.interactedEntities).toEqual([2]);

      const syntax = await callTool<{
        version: string;
        name: string;
        state: string;
        direction: string;
        packetId: number;
        sendable: boolean;
        fields: Array<{ name: string; type: string; presence: string }>;
        referencedTypes: Record<string, unknown>;
        example: { hand: number; sequence: number; rotation: { x: number; y: number } };
      }>(client, "get_syntax_packet", { name: "use_item" });
      expect(syntax).toMatchObject({
        version: "1.21.4",
        name: "use_item",
        state: "play",
        direction: "outgoing",
        sendable: true,
      });
      expect(syntax.packetId).toBeGreaterThanOrEqual(0);
      expect(syntax.fields.map((field) => field.name)).toEqual(["hand", "sequence", "rotation"]);
      expect(syntax.fields[2]).toMatchObject({ name: "rotation", type: "vec2f" });
      expect(syntax.referencedTypes).toHaveProperty("vec2f");
      expect(syntax.example).toMatchObject({ hand: 0, sequence: 0, rotation: { x: 0, y: 0 } });
      const legacySyntax = await callTool<{
        version: string;
        fields: Array<{ name: string }>;
      }>(client, "get_syntax_packet", {
        name: "block_place",
        version: "1.8.8",
      });
      expect(legacySyntax.version).toBe("1.8.8");
      expect(legacySyntax.fields.map((field) => field.name)).toEqual([
        "location",
        "direction",
        "heldItem",
        "cursorX",
        "cursorY",
        "cursorZ",
      ]);
      const badSyntaxName = await client.callTool({
        name: "get_syntax_packet",
        arguments: { name: "not_a_packet" },
      });
      expect(badSyntaxName.isError).toBe(true);
      expect(errorCode(badSyntaxName)).toBe("unknown_packet");

      const sentPacket = await callTool<{
        name: string;
        sent: boolean;
        source: string;
        validated: boolean;
        version: string;
        packetId: number;
        warnings: string[];
      }>(client, "send_packet", {
        name: "client_command",
        data: { actionId: "perform_respawn" },
      });
      expect(sentPacket).toMatchObject({
        source: "bot",
        name: "client_command",
        sent: true,
        validated: true,
        version: "1.21.4",
      });
      expect(sentPacket.packetId).toBeGreaterThanOrEqual(0);
      expect(sentPacket.warnings.length).toBeGreaterThan(0);
      const invalidPacket = await client.callTool({
        name: "send_packet",
        arguments: { name: "client_command", data: { actionId: "not_an_action" } },
      });
      expect(invalidPacket.isError).toBe(true);
      expect(errorCode(invalidPacket)).toBe("invalid_packet_syntax");
      const invalidPacketMissing = await client.callTool({
        name: "send_packet",
        arguments: { name: "use_item", data: {} },
      });
      expect(invalidPacketMissing.isError).toBe(true);
      expect(errorCode(invalidPacketMissing)).toBe("invalid_packet_syntax");
      const warningPacket = await callTool<{
        sent: boolean;
        validated: boolean;
        warnings: string[];
      }>(client, "send_packet", {
        name: "client_command",
        data: { actionId: "request_stats", extra_field: true },
      });
      expect(warningPacket).toMatchObject({ sent: true, validated: true });
      expect(warningPacket.warnings.some((warning) => warning.includes("extra_field"))).toBe(true);
      const unsafePacket = await callTool<{
        source: string;
        name: string;
        sent: boolean;
        validated: boolean;
      }>(client, "send_unsafe_packet", {
        name: "client_command",
        data: { actionId: "not_an_action" },
      });
      expect(unsafePacket).toMatchObject({
        source: "bot",
        name: "client_command",
        sent: true,
        validated: false,
      });
      expect(
        fixture.outgoingPackets.some(
          (packet) =>
            packet.name === "client_command" &&
            (packet.params as { actionId?: string })?.actionId === "perform_respawn",
        ),
      ).toBe(true);

      const aliveRespawn = await callTool<{ sent: boolean; aliveBefore: boolean }>(
        client,
        "respawn",
        { force: false },
      );
      expect(aliveRespawn).toMatchObject({
        source: "bot",
        username: "ProbeBot",
        sent: false,
        aliveBefore: true,
      });
      fixture.bot.health = 0;
      fixture.bot.isAlive = false;
      const deadRespawn = await callTool<{ sent: boolean; aliveBefore: boolean }>(
        client,
        "respawn",
        { force: false },
      );
      expect(deadRespawn).toMatchObject({ sent: true, aliveBefore: false });
      expect(
        fixture.outgoingPackets.filter((packet) => packet.name === "client_command"),
      ).toHaveLength(4);

      const presentEntity = await callTool<{
        found: boolean;
        alreadyMatched: boolean;
        entities: Array<{ id: number }>;
      }>(client, "wait_for_entity", {
        entity_id: 2,
        expect: "present",
        timeout_ms: 1000,
      });
      expect(presentEntity).toMatchObject({
        found: true,
        alreadyMatched: true,
        entities: [{ id: 2 }],
      });
      const changedEntityPromise = callTool<{
        found: boolean;
        timedOut: boolean;
        alreadyMatched: boolean;
        entities: Array<{ id: number }>;
      }>(client, "wait_for_entity", {
        entity_id: 2,
        expect: "changed",
        timeout_ms: 3000,
      });
      await delay(80);
      fixture.bot.entities[2].position = fixture.bot.entities[2].position.offset(1, 0, 0);
      const changedEntity = await changedEntityPromise;
      expect(changedEntity).toMatchObject({
        found: true,
        timedOut: false,
        alreadyMatched: false,
        entities: [{ id: 2 }],
      });
      const absentEntityPromise = callTool<{ found: boolean; timedOut: boolean }>(
        client,
        "wait_for_entity",
        { entity_id: 2, expect: "absent", timeout_ms: 3000 },
      );
      await delay(80);
      delete fixture.bot.entities[2];
      expect(await absentEntityPromise).toMatchObject({ found: true, timedOut: false });

      const presentBlock = await callTool<{
        found: boolean;
        alreadyMatched: boolean;
        block: { name: string };
      }>(client, "wait_for_block", {
        x: 8,
        y: 63,
        z: 10,
        expect: "is",
        block: "grass",
        timeout_ms: 1000,
      });
      expect(presentBlock).toMatchObject({
        found: true,
        alreadyMatched: true,
        block: { name: "grass_block" },
      });
      const changedBlockPromise = callTool<{
        found: boolean;
        timedOut: boolean;
        alreadyMatched: boolean;
        block: { name: string };
      }>(client, "wait_for_block", {
        x: 8,
        y: 63,
        z: 10,
        expect: "changed",
        timeout_ms: 3000,
      });
      await delay(80);
      const blockPos = fixture.bot.entity.position.clone();
      blockPos.x = 8;
      blockPos.y = 63;
      blockPos.z = 10;
      fixture.bot.world.getColumn(0, 0)?.setBlockStateId(blockPos, 0);
      const changedBlock = await changedBlockPromise;
      expect(changedBlock).toMatchObject({
        found: true,
        timedOut: false,
        alreadyMatched: false,
        block: { name: "air" },
      });
      const invalidBlockWait = await client.callTool({
        name: "wait_for_block",
        arguments: { x: 8, y: 63, z: 10, expect: "is", timeout_ms: 100 },
      });
      expect(invalidBlockWait.isError).toBe(true);
      expect(errorCode(invalidBlockWait)).toBe("invalid_block_query");
    } finally {
      await client.close();
      await service.dispose();
    }
  });

  test("waits through connection and cancels pending waits when the session ends", async () => {
    const { fixtures, service } = setupApp({ mode: "manual" });
    const port = await getFreePort();
    const token = generateMcpAuthToken();
    const url = await enableMcp(service, port, token);
    const { client } = await connectClient(url, token);
    try {
      await callTool(client, "launch_bot", {
        host: "127.0.0.1",
        port: 25565,
        username: "ProbeBot",
        version: "1.21.4",
        wait_for_spawn: false,
      });
      const chatPromise = callTool<{
        found: boolean;
        timedOut: boolean;
        messages: Array<{ text: string }>;
      }>(client, "wait_for_chat", {
        contains: "Ready chat",
        timeout_ms: 4000,
      });
      await delay(120);
      const fixture = fixtures[0]!;
      fixture.bot.emit("login");
      fixture.bot.emit("spawn");
      await delay(120);
      fixture.bot.emit("message", chatComponent("Ready chat"), "chat", "Alice", true);
      const chat = await chatPromise;
      expect(chat).toMatchObject({ found: true, timedOut: false });
      expect(chat.messages[0]?.text).toBe("Ready chat");

      const cancelPromise = callTool<{
        found: boolean;
        timedOut: boolean;
        cancelled: boolean;
        waitedMs: number;
      }>(client, "wait_for_chat", {
        contains: "Never arrives",
        timeout_ms: 5000,
      });
      await delay(120);
      await callTool(client, "disconnect_bot");
      const cancelled = await cancelPromise;
      expect(cancelled).toMatchObject({
        found: false,
        timedOut: false,
        cancelled: true,
      });
      expect(cancelled.waitedMs).toBeLessThan(2000);
    } finally {
      await client.close();
      await service.dispose();
    }
  });

  test("validates launches, reuses saved offline accounts, reports failures, and enforces the active limit", async () => {
    const app = setupApp({ fixtureVersion: "1.20.4" });
    const { service, fixtures, capturedOptions } = app;
    const port = await getFreePort();
    const token = generateMcpAuthToken();
    const url = await enableMcp(service, port, token);
    service.updateSettings({ ...service.getSettings(), version: "1.20.4" });
    expect(service.addOfflineAccount("SavedBot").ok).toBe(true);
    const { client } = await connectClient(url, token);
    try {
      const badVersion = await client.callTool({
        name: "launch_bot",
        arguments: { host: "127.0.0.1", port: 25565, username: "ProbeBot", version: "0.0.0" },
      });
      expect(badVersion.isError).toBe(true);
      expect(errorCode(badVersion)).toBe("unsupported_bot_version");

      const badUsername = await client.callTool({
        name: "launch_bot",
        arguments: { host: "127.0.0.1", port: 25565, username: "x" },
      });
      expect(badUsername.isError).toBe(true);
      expect(errorCode(badUsername)).toBe("invalid_bot_username");

      const badAccount = await client.callTool({
        name: "launch_bot",
        arguments: { host: "127.0.0.1", port: 25565, accountId: "missing-account" },
      });
      expect(badAccount.isError).toBe(true);
      expect(errorCode(badAccount)).toBe("account_not_found");

      const savedLaunch = await callTool<{
        bot: { username: string; auth: string; state: string; version: string };
      }>(client, "launch_bot", { host: "127.0.0.1", port: 25566 });
      expect(savedLaunch.bot).toMatchObject({
        username: "SavedBot",
        auth: "offline",
        state: "ready",
        version: "1.20.4",
      });
      expect(capturedOptions[0]).toMatchObject({
        host: "127.0.0.1",
        port: 25566,
        username: "SavedBot",
        auth: "offline",
        version: "1.20.4",
      });

      const tooMany = await client.callTool({
        name: "launch_bot",
        arguments: {
          host: "127.0.0.1",
          port: 25567,
          username: "SecondBot",
          version: "1.20.4",
        },
      });
      expect(tooMany.isError).toBe(true);
      expect(errorCode(tooMany)).toBe("bot_already_running");
      expect(toolText(tooMany)).toContain("Only one Mineflayer bot is allowed per Cheese window");
      expect(toolText(tooMany)).toContain("SavedBot");
      expect(fixtures.length).toBe(1);

      await callTool(client, "disconnect_bot", {});

      app.setMode("fail");
      const failedRaw = await client.callTool({
        name: "launch_bot",
        arguments: {
          host: "127.0.0.1",
          port: 25567,
          username: "ProbeBot",
          version: "1.20.4",
          spawn_timeout_ms: 5000,
        },
      });
      expect(failedRaw.isError).toBe(true);
      expect(errorCode(failedRaw)).toBe("bot_launch_failed");
      expect(toolText(failedRaw)).toContain("ECONNREFUSED");

      const failedList = service.getBotsSnapshot();
      const failedBot = failedList.bots.find((bot) => bot.state === "error");
      expect(failedBot).toBeDefined();
      const failedState = await callTool<{
        source: string;
        active: boolean;
        ready: boolean;
        bot: { state: string };
      }>(client, "get_state", {});
      expect(failedState).toMatchObject({
        source: "bot",
        active: false,
        ready: false,
        bot: { state: "error" },
      });

      // A terminal bot does not block a new launch; the old session is replaced.
      app.setMode("manual");
      const manual = await callTool<{ bot: { state: string } }>(client, "launch_bot", {
        host: "127.0.0.1",
        port: 25568,
        username: "Manual0",
        version: "1.20.4",
        wait_for_spawn: false,
      });
      expect(manual.bot.state).toBe("connecting");
      const afterReplace = service.getBotsSnapshot();
      expect(afterReplace.total).toBe(1);
      expect(afterReplace.bots[0]).toMatchObject({ username: "Manual0", state: "connecting" });
      expect(afterReplace.bots.some((bot) => bot.state === "error")).toBe(false);

      const overflow = await client.callTool({
        name: "launch_bot",
        arguments: {
          host: "127.0.0.1",
          port: 25570,
          username: "Overflow",
          version: "1.20.4",
          wait_for_spawn: false,
        },
      });
      expect(overflow.isError).toBe(true);
      expect(errorCode(overflow)).toBe("bot_already_running");
      expect(toolText(overflow)).toContain("Manual0");

      const pending = await callTool<{
        source: string;
        active: boolean;
        ready: boolean;
        bot: { state: string };
      }>(client, "get_state", {});
      expect(pending).toMatchObject({ source: "bot", active: true, ready: false });
      expect(pending.bot.state).toBe("connecting");
      const pendingShot = await client.callTool({
        name: "screenshot",
        arguments: {},
      });
      expect(pendingShot.isError).toBe(true);
      expect(errorCode(pendingShot)).toBe("bot_not_ready");

      const finalList = service.getBotsSnapshot();
      expect(finalList).toMatchObject({ total: 1, active: 1, ready: 0 });
      expect(fixtures.length).toBe(3);
    } finally {
      await client.close();
      await service.dispose();
    }
  }, 30_000);
});
