// WebStorm's ES6UnusedImports false-positives on `test` when a literal contains the word "test".
//noinspection ES6UnusedImports
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { generateMcpAuthToken } from "@shared/settings/mcp";
import { PNG } from "pngjs";
import nbt from "prismarine-nbt";
import { AppService } from "@/main/app/AppService";
import { createFakeMineflayerBot, fillFlatTerrain } from "../support/botFixtures";
import { delay, getFreePort, makeTempDir, waitUntil } from "../support/helpers";
import { callTool, errorCode, toolText } from "../support/mcpClient";
import {
  registerTestResources,
  startMockBackend,
  startProxyAndJoin,
} from "../support/testResources";

const { cleanups, openBackends } = registerTestResources();

const require = createRequire(import.meta.url);
const mineflayerRequire = createRequire(require.resolve("mineflayer"));

function setupApp(options: { withFakeBot?: boolean } = {}) {
  const root = makeTempDir("session-render");
  cleanups.push(root);
  const fixtures: Array<ReturnType<typeof createFakeMineflayerBot>> = [];
  const service = new AppService({
    dataDir: join(root, "data"),
    downloadsDir: join(root, "downloads"),
    emit: () => undefined,
    configWatchIntervalMs: 0,
    botFactory: options.withFakeBot
      ? () => {
          const fixture = createFakeMineflayerBot();
          fixtures.push(fixture);
          setTimeout(() => {
            fixture.bot.emit("login");
            fixture.bot.emit("spawn");
          }, 10);
          return fixture.bot;
        }
      : undefined,
  });
  expect(service.addOfflineAccount("SessionUser").ok).toBe(true);
  const account = service.getAccounts().find((entry) => entry.username === "SessionUser");
  if (!account) throw new Error("Missing offline account");
  service.updateSettings({
    ...service.getSettings(),
    selectedAccountId: account.id,
    version: "1.21.4",
  });
  return { root, service, fixtures };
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
  const client = new Client({ name: "cheese-session-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(result.data.mcpStatus.url!), {
    authProvider: { token: async () => token },
  });
  await client.connect(transport);
  return { client, url: result.data.mcpStatus.url! };
}

function decodePngBlock(result: Awaited<ReturnType<Client["callTool"]>>) {
  const imageBlock = result.content.find((entry) => entry.type === "image");
  if (imageBlock?.type !== "image") throw new Error("Tool result had no image block");
  expect(imageBlock.mimeType).toBe("image/png");
  const imageBytes = Buffer.from(imageBlock.data, "base64");
  const png = PNG.sync.read(imageBytes);
  const textBlock = result.content.find((entry) => entry.type === "text");
  if (textBlock?.type !== "text") throw new Error("Tool result had no metadata text block");
  return { png, metadata: JSON.parse(textBlock.text) as Record<string, any> };
}

function textComponent(text: string) {
  return nbt.comp({ text: nbt.string(text) });
}

function buildFlatChunk(version: string) {
  const registry = mineflayerRequire("prismarine-registry")(version);
  const Chunk = mineflayerRequire("prismarine-chunk")(registry);
  const chunk = new Chunk({ minY: -64, worldHeight: 384 });
  fillFlatTerrain(
    chunk,
    registry.blocksByName.stone.defaultState,
    registry.blocksByName.grass_block.defaultState,
  );
  return chunk;
}

function sendSessionWorldPackets(serverClient: any, version: string) {
  const chunk = buildFlatChunk(version);
  const light = chunk.dumpLight();
  if (version === "1.20.4") {
    serverClient.write("login", {
      entityId: 1,
      isHardcore: false,
      worldNames: ["minecraft:overworld"],
      maxPlayers: 20,
      viewDistance: 8,
      simulationDistance: 8,
      reducedDebugInfo: false,
      enableRespawnScreen: true,
      doLimitedCrafting: false,
      worldType: "minecraft:overworld",
      worldName: "minecraft:overworld",
      hashedSeed: 0n,
      gameMode: 0,
      previousGameMode: -1,
      isDebug: false,
      isFlat: true,
      death: undefined,
      portalCooldown: 0,
    });
  } else {
    serverClient.write("login", {
      entityId: 1,
      isHardcore: false,
      worldNames: ["minecraft:overworld"],
      maxPlayers: 20,
      viewDistance: 8,
      simulationDistance: 8,
      reducedDebugInfo: false,
      enableRespawnScreen: true,
      doLimitedCrafting: false,
      worldState: {
        dimension: 0,
        name: "minecraft:overworld",
        hashedSeed: 0n,
        gamemode: "survival",
        previousGamemode: 255,
        isDebug: false,
        isFlat: true,
        death: undefined,
        portalCooldown: 0,
        seaLevel: 63,
      },
      enforcesSecureChat: false,
    });
  }
  serverClient.write("position", {
    x: 8.5,
    y: 65,
    z: 8.5,
    yaw: 0,
    pitch: 0,
    flags: 0,
    teleportId: 1,
  });
  serverClient.write("map_chunk", {
    x: 0,
    z: 0,
    heightmaps: nbt.comp({ MOTION_BLOCKING: nbt.longArray(new Array(37).fill(0n)) }),
    chunkData: chunk.dump(),
    blockEntities: [],
    skyLightMask: light.skyLightMask,
    blockLightMask: light.blockLightMask,
    emptySkyLightMask: light.emptySkyLightMask,
    emptyBlockLightMask: light.emptyBlockLightMask,
    skyLight: light.skyLight,
    blockLight: light.blockLight,
  });
  serverClient.write("update_time", { age: 0n, time: 6000n });
  serverClient.write("update_health", { health: 14, food: 13, foodSaturation: 2 });
  serverClient.write("experience", { experienceBar: 0.6, level: 3, totalExperience: 42 });
  serverClient.write("system_chat", {
    content: textComponent("Hello proxied session!"),
    isActionBar: false,
  });
  serverClient.write("system_chat", {
    content: textComponent("Mana 42/100"),
    isActionBar: true,
  });
  serverClient.write("boss_bar", {
    entityUUID: "11111111-2222-4333-8444-555555555555",
    action: 0,
    title: textComponent("Ender Dragon"),
    health: 0.75,
    color: 0,
    dividers: 0,
    flags: 0,
  });
  serverClient.write("scoreboard_objective", {
    name: "side",
    action: 0,
    displayText: textComponent("Arena"),
    type: 0,
  });
  serverClient.write("scoreboard_display_objective", { position: 1, name: "side" });
  serverClient.write("scoreboard_score", { itemName: "Kills", scoreName: "side", value: 5 });
  serverClient.write("playerlist_header", {
    header: textComponent("Proxied Server"),
    footer: textComponent("session.example"),
  });
}

function sendSessionInventory(serverClient: any, version: string) {
  const registry = mineflayerRequire("prismarine-registry")(version);
  const Item = mineflayerRequire("prismarine-item")(registry);
  const empty = Item.toNotch(null);
  const items = Array.from({ length: 46 }, () => empty);
  const planks = Item.toNotch(new Item(registry.itemsByName.oak_planks.id, 32, 0, null));
  items[36] = Item.toNotch(new Item(registry.itemsByName.ender_pearl.id, 16, 0, null));
  items[38] = planks;
  items[41] = planks;
  serverClient.write("window_items", {
    windowId: 0,
    stateId: 0,
    items,
    carriedItem: empty,
  });
}

async function connectProxiedSession(service: AppService, version = "1.21.4") {
  const { backend, port: backendPort } = await startMockBackend(version, openBackends);
  return startProxyAndJoin({
    service,
    version,
    backendPort,
    backend,
  });
}

describe("proxied session rendering", () => {
  test("renders screenshots, panoramas, and HUD from captured proxy traffic", async () => {
    const { root, service } = setupApp();
    const { client: mcp } = await enableMcp(service);
    const joined = await connectProxiedSession(service);
    try {
      const serverClient = joined.serverClient as { write: (name: string, data: unknown) => void };
      sendSessionWorldPackets(serverClient, "1.21.4");

      await waitUntil(
        () => {
          const snapshot = service.getSessionRenderService().getSnapshot();
          const hud = service.getSessionRenderService().getActiveHud()?.hud;
          return snapshot.ready && hud?.health === 14 && hud.food === 13;
        },
        8000,
        "session observer readiness",
      );

      // Client-side camera packets drive the screenshot rotation/position.
      (joined.client as unknown as { write: (name: string, data: unknown) => void }).write(
        "position_look",
        {
          x: 10.5,
          y: 65,
          z: 9.5,
          yaw: 90,
          pitch: 15,
          flags: { onGround: true, hasHorizontalCollision: false },
        },
      );
      await waitUntil(
        () => {
          const position = service.getSessionRenderService().getSnapshot().position;
          return position?.x === 10.5 && position?.z === 9.5;
        },
        5000,
        "session position update",
      );

      const snapshot = service.getSessionRenderService().getSnapshot();
      expect(snapshot).toMatchObject({
        active: true,
        username: "SessionUser",
        version: "1.21.4",
        ready: true,
        dimension: "overworld",
        health: 14,
        food: 13,
      });
      expect(snapshot.position).toMatchObject({ x: 10.5, y: 65, z: 9.5 });

      const hud = service.getSessionRenderService().getActiveHud();
      expect(hud?.hud.health).toBe(14);
      expect(hud?.hud.food).toBe(13);
      expect(hud?.hud.experience.level).toBe(3);
      expect(hud?.hud.chat.map((entry) => entry.text)).toContain("Hello proxied session!");
      expect(hud?.hud.actionBar?.text).toBe("Mana 42/100");
      expect(hud?.hud.bossBars[0]).toMatchObject({ title: "Ender Dragon", health: 0.75 });
      expect(hud?.hud.scoreboard.sidebar).toMatchObject({ title: "Arena" });
      expect(hud?.hud.scoreboard.sidebar?.items).toEqual([
        expect.objectContaining({ name: "Kills", value: 5 }),
      ]);
      expect(hud?.hud.tabList.header).toBe("Proxied Server");

      const position = await callTool<{
        source: string;
        username: string;
        position: { x: number; y: number; z: number };
        rotation: { yawDegrees: number; pitchDegrees: number };
        dimension: string;
        blockPosition: { x: number; y: number; z: number };
        facing: string;
      }>(mcp, "get_position");
      expect(position).toMatchObject({
        source: "session",
        username: "SessionUser",
        position: { x: 10.5, y: 65, z: 9.5 },
        dimension: "overworld",
        blockPosition: { x: 10, y: 65, z: 9 },
        facing: "west",
      });
      expect(position.rotation.yawDegrees).toBeCloseTo(90, 1);

      const scoreboard = await callTool<{
        source: string;
        present: string[];
        scoreboard: {
          sidebar: { title: string; items: Array<{ name: string; value: number }> };
        };
      }>(mcp, "get_scoreboard");
      expect(scoreboard).toMatchObject({
        source: "session",
        present: ["sidebar"],
        scoreboard: { sidebar: { title: "Arena" } },
      });
      expect(scoreboard.scoreboard.sidebar.items).toEqual([
        expect.objectContaining({ name: "Kills", value: 5 }),
      ]);

      const chat = await callTool<{
        source: string;
        messages: Array<{ text: string }>;
        actionBar: { text: string } | null;
      }>(mcp, "get_chat");
      expect(chat.source).toBe("session");
      expect(chat.messages.map((entry) => entry.text)).toContain("Hello proxied session!");
      expect(chat.actionBar?.text).toBe("Mana 42/100");

      const tabList = await callTool<{
        source: string;
        tabList: { header: string; footer: string };
      }>(mcp, "get_tab_list");
      expect(tabList).toMatchObject({
        source: "session",
        tabList: { header: "Proxied Server", footer: "session.example" },
      });

      const closedWindow = await callTool<{ source: string; open: boolean; window: unknown }>(
        mcp,
        "get_window",
      );
      expect(closedWindow).toMatchObject({ source: "session", open: false, window: null });

      const inventory = await callTool<{
        source: string;
        selectedSlot: number;
        slots: unknown[];
        hotbar: unknown[];
      }>(mcp, "get_inventory");
      expect(inventory.source).toBe("session");
      expect(inventory.selectedSlot).toBe(0);
      expect(Array.isArray(inventory.slots)).toBe(true);
      expect(inventory.hotbar).toHaveLength(9);

      const scoreboardWait = await callTool<{
        found: boolean;
        timedOut: boolean;
        alreadyMatched: boolean;
        matching: Array<{ position: string }>;
      }>(mcp, "wait_for_scoreboard", {
        position: "sidebar",
        title: "Arena",
        timeout_ms: 1000,
      });
      expect(scoreboardWait).toMatchObject({
        found: true,
        timedOut: false,
        alreadyMatched: true,
      });
      expect(scoreboardWait.matching[0]?.position).toBe("sidebar");

      const changedScoreboardPromise = callTool<{
        found: boolean;
        timedOut: boolean;
        scoreboard: {
          sidebar: { items: Array<{ name: string; value: number }> };
        };
      }>(mcp, "wait_for_scoreboard", {
        position: "sidebar",
        expect: "changed",
        timeout_ms: 3000,
      });
      await delay(150);
      serverClient.write("scoreboard_score", { itemName: "Kills", scoreName: "side", value: 9 });
      const changedScoreboard = await changedScoreboardPromise;
      expect(changedScoreboard).toMatchObject({ found: true, timedOut: false });
      expect(changedScoreboard.scoreboard.sidebar.items).toEqual([
        expect.objectContaining({ name: "Kills", value: 9 }),
      ]);

      const closedWindowWait = await callTool<{ found: boolean; timedOut: boolean; open: boolean }>(
        mcp,
        "wait_for_window",
        { expect: "closed", timeout_ms: 1000 },
      );
      expect(closedWindowWait).toMatchObject({ found: true, timedOut: false, open: false });

      const missedWindowWait = await callTool<{
        found: boolean;
        timedOut: boolean;
        window: unknown;
      }>(mcp, "wait_for_window", { title: "Missing GUI", timeout_ms: 80 });
      expect(missedWindowWait).toMatchObject({
        found: false,
        timedOut: true,
        window: null,
      });

      const existingChatWait = await callTool<{
        found: boolean;
        alreadyMatched: boolean;
        messages: Array<{ text: string }>;
      }>(mcp, "wait_for_chat", {
        contains: "Hello proxied session",
        include_existing: true,
        timeout_ms: 1000,
      });
      expect(existingChatWait).toMatchObject({ found: true, alreadyMatched: true });
      expect(existingChatWait.messages[0]?.text).toBe("Hello proxied session!");

      const lookbackPacket = await callTool<{
        source: string;
        found: boolean;
        timedOut: boolean;
        packets: Array<{ name: string; direction: string }>;
      }>(mcp, "wait_for_packet", {
        name: "system_chat",
        direction: "incoming",
        lookback_ms: 10_000,
        timeout_ms: 500,
      });
      expect(lookbackPacket).toMatchObject({
        source: "session",
        found: true,
        timedOut: false,
      });
      expect(lookbackPacket.packets[0]).toMatchObject({
        name: "system_chat",
        direction: "incoming",
      });

      const sessionPackets = await callTool<{
        source: string;
        total: number;
        packets: Array<{ name: string; direction: string }>;
      }>(mcp, "get_session_packets", {
        name: "system_chat",
        direction: "incoming",
        order: "oldest",
      });
      expect(sessionPackets.source).toBe("session");
      expect(sessionPackets.total).toBeGreaterThanOrEqual(2);
      expect(sessionPackets.packets[0]).toMatchObject({
        name: "system_chat",
        direction: "incoming",
      });

      const assetRoot = join(root, "data", "bot-rendering", "bedrock-samples", "resource_pack");
      mkdirSync(join(assetRoot, "models"), { recursive: true });
      mkdirSync(join(assetRoot, "entity"), { recursive: true });
      const installedAssets = await callTool<{ installed: boolean; alreadyPresent: boolean }>(
        mcp,
        "install_render_assets",
      );
      expect(installedAssets).toMatchObject({ installed: false, alreadyPresent: true });

      const shotRaw = await mcp.callTool({
        name: "screenshot",
        arguments: { width: 640, height: 360, include_hud: true, view_distance: 2 },
      });
      expect(shotRaw.isError).not.toBe(true);
      const shot = decodePngBlock(shotRaw);
      expect(shot.png.width).toBe(640);
      expect(shot.png.height).toBe(360);
      expect(shot.metadata).toMatchObject({
        source: "session",
        username: "SessionUser",
        width: 640,
        height: 360,
        format: "png",
        mimeType: "image/png",
      });
      expect(shot.metadata.position).toMatchObject({ x: 10.5, y: 65, z: 9.5 });
      expect(shot.metadata.rotation.yawDegrees).toBeCloseTo(90, 1);
      expect(shot.metadata.rotation.pitchDegrees).toBeCloseTo(-15, 1);
      expect(shot.metadata.hud.surfaces).toEqual(
        expect.arrayContaining([
          "bossBars",
          "scoreboard",
          "actionBar",
          "chat",
          "crosshair",
          "hotbar",
          "statusBars",
        ]),
      );

      // The shared screenshot tool renders the proxied session when no bot is active.
      const genericRaw = await mcp.callTool({
        name: "screenshot",
        arguments: { width: 320, height: 180, include_hud: false },
      });
      expect(genericRaw.isError).not.toBe(true);
      expect(decodePngBlock(genericRaw).metadata).toMatchObject({
        source: "session",
        username: "SessionUser",
      });

      const panoramaRaw = await mcp.callTool({
        name: "panorama",
        arguments: { width: 160, height: 90, faces: 4, include_hud: false, view_distance: 2 },
      });
      expect(panoramaRaw.isError).not.toBe(true);
      const panorama = decodePngBlock(panoramaRaw);
      expect(panorama.png.width).toBe(640);
      expect(panorama.png.height).toBe(90);
      expect(panorama.metadata).toMatchObject({ source: "session", faces: 4 });

      // The live view window stream renders the same proxied session as JPEG frames.
      expect(service.getLiveViewState().status).toMatchObject({
        source: "session",
        state: "ready",
        username: "SessionUser",
        version: "1.21.4",
      });
      const liveSettings = {
        ...service.getLiveViewState().settings,
        width: 480,
        height: 270,
        viewDistance: 2,
        includeHud: true,
      };
      expect(service.updateLiveViewSettings(liveSettings).ok).toBe(true);
      const liveFrame = await service.renderLiveFrame();
      expect(liveFrame.status).toBe("frame");
      if (liveFrame.status === "frame") {
        expect(liveFrame.live).toMatchObject({ source: "session", state: "ready" });
        expect(liveFrame.frame.mimeType).toBe("image/jpeg");
        expect(liveFrame.frame.meta).toMatchObject({
          source: "session",
          username: "SessionUser",
          width: 480,
          height: 270,
        });
        expect(liveFrame.frame.meta.position).toMatchObject({ x: 10.5, y: 65, z: 9.5 });
        const jpegBytes = Buffer.from(liveFrame.frame.imageBase64, "base64");
        expect(jpegBytes.subarray(0, 3).toString("hex")).toBe("ffd8ff");
        expect(jpegBytes.length).toBe(liveFrame.frame.meta.bytes);
      }

      const sessionHud = await callTool<{ hud: { health: number; chat: Array<{ text: string }> } }>(
        mcp,
        "get_hud",
      );
      expect(sessionHud.hud.health).toBe(14);
      expect(sessionHud.hud.chat.map((entry) => entry.text)).toContain("Hello proxied session!");

      const sessionState = await callTool<{
        source: string;
        active: boolean;
        ready: boolean;
        hud: unknown;
      }>(mcp, "get_state");
      expect(sessionState).toMatchObject({ source: "session", active: true, ready: true });
      expect(sessionState.hud).not.toBeNull();

      // Ending the proxy session clears the observer and session tools report it.
      await service.stopListening();
      await waitUntil(
        () => !service.getSessionRenderService().hasActiveSession(),
        3000,
        "session observer cleanup",
      );
      const missingRaw = await mcp.callTool({ name: "screenshot", arguments: {} });
      expect(missingRaw.isError).toBe(true);
      expect(errorCode(missingRaw)).toBe("session_not_active");
      const inactiveState = await callTool<{
        source: string | null;
        active: boolean;
        hud: unknown;
      }>(mcp, "get_state");
      expect(inactiveState).toMatchObject({ source: null, active: false, hud: null });
      const liveAfterEnd = await service.renderLiveFrame();
      expect(liveAfterEnd.status).toBe("unavailable");
      expect(liveAfterEnd.live.state).toBe("idle");
    } finally {
      await mcp.close();
      await service.dispose();
    }
  }, 40_000);

  test("renders a 1.20.4 proxied session", async () => {
    const { service } = setupApp();
    const { client: mcp } = await enableMcp(service);
    const joined = await connectProxiedSession(service, "1.20.4");
    try {
      const serverClient = joined.serverClient as { write: (name: string, data: unknown) => void };
      sendSessionWorldPackets(serverClient, "1.20.4");
      await waitUntil(
        () => {
          const snapshot = service.getSessionRenderService().getSnapshot();
          const hud = service.getSessionRenderService().getActiveHud()?.hud;
          return snapshot.ready && hud?.health === 14;
        },
        8000,
        "1.20.4 session observer readiness",
      );
      const shotRaw = await mcp.callTool({
        name: "screenshot",
        arguments: { width: 320, height: 180, include_hud: true, view_distance: 2 },
      });
      expect(shotRaw.isError).not.toBe(true);
      const shot = decodePngBlock(shotRaw);
      expect(shot.png.width).toBe(320);
      expect(shot.metadata.username).toBe("SessionUser");
      expect(shot.metadata.hud.surfaces).toEqual(
        expect.arrayContaining(["bossBars", "scoreboard", "chat"]),
      );
    } finally {
      await mcp.close();
      await service.dispose();
    }
  }, 40_000);

  test("drives a proxied session with action tools, syncs the client, and filters conflicts", async () => {
    const { service } = setupApp();
    const { client: mcp } = await enableMcp(service);
    const joined = await connectProxiedSession(service);
    try {
      const server = joined.serverClient as any;
      const rawClient = joined.client as any;
      sendSessionWorldPackets(server, "1.21.4");
      await waitUntil(
        () => {
          const snapshot = service.getSessionRenderService().getSnapshot();
          const hud = service.getSessionRenderService().getActiveHud()?.hud;
          return snapshot.ready && hud?.health === 14;
        },
        8000,
        "session controller readiness",
      );

      const chats: any[] = [];
      const commands: any[] = [];
      const looks: any[] = [];
      const serverPositions: any[] = [];
      const clicks: any[] = [];
      const closes: any[] = [];
      const confirms: any[] = [];
      const fakePositions: any[] = [];
      const clientCloses: any[] = [];
      const serverHeldSlots: any[] = [];
      const clientHeldSlots: any[] = [];
      const injectedChats: any[] = [];
      const injectedWindows: any[] = [];
      server.on("chat_message", (packet: unknown) => chats.push(packet));
      server.on("chat_command", (packet: unknown) => commands.push(packet));
      server.on("look", (packet: unknown) => looks.push(packet));
      server.on("position_look", (packet: unknown) => serverPositions.push(packet));
      server.on("position", (packet: unknown) => serverPositions.push(packet));
      server.on("window_click", (packet: unknown) => clicks.push(packet));
      server.on("close_window", (packet: unknown) => closes.push(packet));
      server.on("teleport_confirm", (packet: unknown) => confirms.push(packet));
      server.on("held_item_slot", (packet: unknown) => serverHeldSlots.push(packet));
      rawClient.on("position", (packet: unknown) => fakePositions.push(packet));
      rawClient.on("close_window", (packet: unknown) => clientCloses.push(packet));
      rawClient.on("held_item_slot", (packet: unknown) => clientHeldSlots.push(packet));
      rawClient.on("system_chat", (packet: unknown) => injectedChats.push(packet));
      rawClient.on("open_window", (packet: unknown) => injectedWindows.push(packet));

      const selected = await callTool<{
        source: string;
        username: string;
        selectedSlot: number;
      }>(mcp, "select_slot", { slot: 3 });
      expect(selected).toMatchObject({
        source: "session",
        username: "SessionUser",
        selectedSlot: 3,
      });
      await waitUntil(
        () => serverHeldSlots.length > 0 && clientHeldSlots.length > 0,
        3000,
        "session held slot sync",
      );
      expect(serverHeldSlots[0]).toMatchObject({ slotId: 3 });
      expect(clientHeldSlots[0]).toMatchObject({ slot: 3 });
      await waitUntil(
        () => service.getSessionRenderService().getSnapshot().ready,
        1000,
        "session still ready after slot select",
      );
      const sessionInventory = await callTool<{ selectedSlot: number }>(mcp, "get_inventory");
      expect(sessionInventory.selectedSlot).toBe(3);

      const chat = await callTool<{ message: string; whisperTo: string | null }>(mcp, "chat", {
        message: "Hello from session",
      });
      expect(chat).toMatchObject({ message: "Hello from session", whisperTo: null });
      await waitUntil(() => chats.length > 0, 3000, "session chat packet");
      expect(chats[0]?.message).toBe("Hello from session");

      await callTool(mcp, "chat", { message: "secret", whisper_to: "Alice" });
      await waitUntil(() => commands.length > 0, 3000, "session command packet");
      expect(commands[0]?.command).toBe("tell Alice secret");

      const chatPackets = await callTool<{
        source: string;
        packets: Array<{
          name: string;
          direction: string;
          sequence: number;
          data?: { message?: string };
          rawHex: string;
          rawBytes: number;
        }>;
      }>(mcp, "get_session_packets", {
        name: "chat_message",
        direction: "outgoing",
        order: "newest",
        include_raw_hex: true,
      });
      expect(chatPackets.source).toBe("session");
      expect(chatPackets.packets[0]).toMatchObject({
        name: "chat_message",
        direction: "outgoing",
      });
      expect(chatPackets.packets[0]?.data?.message).toBe("Hello from session");
      expect(chatPackets.packets[0]?.rawHex).toMatch(/^[0-9a-f]+$/);
      expect(chatPackets.packets[0]?.rawHex.length).toBe(chatPackets.packets[0]!.rawBytes * 2);

      const chatCursor = await callTool<{ latestSequence: number }>(mcp, "get_session_packets", {
        limit: 1,
      });
      await callTool(mcp, "chat", { message: "Incremental session chat" });
      await waitUntil(
        () => chats.some((chat) => chat.message === "Incremental session chat"),
        3000,
        "incremental session chat",
      );
      const incrementalChats = await callTool<{
        packets: Array<{ name: string; sequence: number; data?: { message?: string } }>;
      }>(mcp, "get_session_packets", {
        name: "chat_message",
        direction: "outgoing",
        order: "oldest",
        after_sequence: chatCursor.latestSequence,
      });
      expect(incrementalChats.packets.length).toBeGreaterThanOrEqual(1);
      expect(
        incrementalChats.packets.every((packet) => packet.sequence > chatCursor.latestSequence),
      ).toBe(true);
      expect(incrementalChats.packets.at(-1)?.data?.message).toBe("Incremental session chat");

      const packetWaitPromise = callTool<{
        found: boolean;
        timedOut: boolean;
        packets: Array<{ name: string; direction: string; rawHex: string; rawBytes: number }>;
      }>(mcp, "wait_for_packet", {
        name: "system_chat",
        direction: "incoming",
        timeout_ms: 3000,
        include_raw_hex: true,
      });
      await delay(150);
      server.write("system_chat", {
        content: textComponent("Fresh proxy packet"),
        isActionBar: false,
      });
      const packetWait = await packetWaitPromise;
      expect(packetWait).toMatchObject({ found: true, timedOut: false });
      expect(packetWait.packets[0]).toMatchObject({
        name: "system_chat",
        direction: "incoming",
      });
      expect(packetWait.packets[0]?.rawHex).toMatch(/^[0-9a-f]+$/);
      expect(packetWait.packets[0]?.rawHex.length).toBe(packetWait.packets[0]!.rawBytes * 2);

      const chatWaitPromise = callTool<{
        found: boolean;
        timedOut: boolean;
        messages: Array<{ text: string }>;
      }>(mcp, "wait_for_chat", {
        contains: "Fresh proxy chat",
        timeout_ms: 3000,
      });
      await delay(150);
      server.write("system_chat", {
        content: textComponent("Fresh proxy chat from server"),
        isActionBar: false,
      });
      const chatWait = await chatWaitPromise;
      expect(chatWait).toMatchObject({ found: true, timedOut: false });
      expect(chatWait.messages[0]?.text).toBe("Fresh proxy chat from server");

      const injectedChat = await callTool<{
        source: string;
        name: string;
        packetId: number;
        version: string;
        sent: boolean;
        validated: boolean;
        warnings: string[];
      }>(mcp, "inject_client_packet", {
        name: "system_chat",
        data: {
          content: {
            type: "compound",
            value: { text: { type: "string", value: "Injected UI message" } },
          },
          isActionBar: false,
        },
      });
      expect(injectedChat).toMatchObject({
        source: "session",
        name: "system_chat",
        version: "1.21.4",
        sent: true,
        validated: true,
      });
      expect(injectedChat.packetId).toBeGreaterThanOrEqual(0);
      expect(injectedChat.warnings.join(" ")).toContain("Synthetic clientbound");
      await waitUntil(() => injectedChats.length > 0, 3000, "injected client chat delivery");
      const injectedChatState = await callTool<{ messages: Array<{ text: string }> }>(
        mcp,
        "get_chat",
        { contains: "Injected UI message", limit: 5 },
      );
      expect(
        injectedChatState.messages.some((message) => message.text.includes("Injected UI message")),
      ).toBe(true);
      const injectedEvents = await callTool<{
        packets: Array<{
          name: string;
          direction: string;
          rawHex: string;
          provenance?: { reason?: string };
        }>;
      }>(mcp, "get_session_packets", {
        name: "system_chat",
        direction: "incoming",
        order: "newest",
        include_raw_hex: true,
        limit: 5,
      });
      expect(
        injectedEvents.packets.some(
          (packet) => packet.provenance?.reason === "client_injection" && packet.rawHex.length > 0,
        ),
      ).toBe(true);
      const injectedWindow = await callTool<{ name: string; sent: boolean; validated: boolean }>(
        mcp,
        "inject_client_packet",
        {
          name: "open_window",
          data: {
            windowId: 7,
            inventoryType: 0,
            windowTitle: {
              type: "compound",
              value: { text: { type: "string", value: "Injected Chest" } },
            },
          },
        },
      );
      expect(injectedWindow).toMatchObject({
        name: "open_window",
        sent: true,
        validated: true,
      });
      await waitUntil(
        () => service.getSessionRenderService().getActiveHud()?.hud.menu?.id === 7,
        3000,
        "injected session window state",
      );
      await waitUntil(() => injectedWindows.length > 0, 3000, "injected client window delivery");
      const injectedWindowState = await callTool<{
        source: string;
        open: boolean;
        window: { id: number; title: string } | null;
      }>(mcp, "get_window");
      expect(injectedWindowState).toMatchObject({
        source: "session",
        open: true,
        window: { id: 7, title: "Injected Chest" },
      });
      await callTool(mcp, "inject_client_packet", { name: "close_window", data: { windowId: 7 } });
      await waitUntil(
        () => service.getSessionRenderService().getActiveHud()?.hud.menu === null,
        3000,
        "injected session window close",
      );
      const invalidInjection = await mcp.callTool({
        name: "inject_client_packet",
        arguments: {
          name: "open_window",
          data: { windowId: "bad", inventoryType: 0, windowTitle: { text: "Bad" } },
        },
      });
      expect(invalidInjection.isError).toBe(true);
      expect(errorCode(invalidInjection)).toBe("invalid_packet_syntax");

      const looked = await callTool<{
        rotation: { yawDegrees: number; pitchDegrees: number };
      }>(mcp, "look", { look_at: { x: 18.5, y: 65 + 1.62, z: 8.5 } });
      expect(looked.rotation.yawDegrees).toBeCloseTo(-90, 0);
      await waitUntil(() => looks.length > 0, 3000, "session look packet");
      expect(looks[0]?.yaw).toBeCloseTo(270, 0);
      await waitUntil(() => fakePositions.length > 0, 3000, "client position sync");
      const synced = fakePositions[fakePositions.length - 1];
      expect(synced).toMatchObject({ x: 8.5, z: 8.5 });
      expect(synced.yaw).toBeCloseTo(270, 0);

      // Synthetic teleport confirmations must not be forwarded to the real server.
      rawClient.write("teleport_confirm", { teleportId: synced.teleportId });
      await delay(60);
      expect(confirms.some((packet) => packet.teleportId === synced.teleportId)).toBe(false);

      // Real server teleport confirmations and matching client movement still pass through.
      rawClient.write("teleport_confirm", { teleportId: 12345 });
      await waitUntil(
        () => confirms.some((packet) => packet.teleportId === 12345),
        3000,
        "real teleport confirm forwarded",
      );
      const matchingBefore = serverPositions.length;
      rawClient.write("position_look", {
        x: 8.5,
        y: 65,
        z: 8.5,
        yaw: 270,
        pitch: 0,
        flags: { onGround: true, hasHorizontalCollision: false },
      });
      await waitUntil(
        () => serverPositions.length > matchingBefore,
        3000,
        "matching client movement forwarded",
      );

      const controlled = await callTool<{ controls: string[] }>(mcp, "control", {
        control: "forward",
        state: true,
      });
      expect(controlled.controls).toEqual(["forward"]);
      await waitUntil(
        () => serverPositions.some((packet) => packet.x > 8.7),
        3000,
        "session forward movement",
      );
      await waitUntil(
        () => fakePositions.some((packet) => packet.x > 8.7),
        3000,
        "client position updates",
      );

      // A stale/wrong client position must never reach the server while Cheese owns movement.
      rawClient.write("position_look", {
        x: 500,
        y: 200,
        z: 500,
        yaw: 0,
        pitch: 0,
        flags: { onGround: false, hasHorizontalCollision: false },
      });
      await delay(80);
      expect(serverPositions.some((packet) => Math.abs(packet.x - 500) < 1)).toBe(false);

      const released = await callTool<{ controls: string[] }>(mcp, "control", {
        control: "forward",
        state: false,
      });
      expect(released.controls).toEqual([]);

      const state = await callTool<{
        source: string;
        controls: string[];
        navigation: { status: string };
      }>(mcp, "get_state");
      expect(state).toMatchObject({ source: "session", controls: [] });

      const clicked = await callTool<{ clicked: boolean; slot: number }>(mcp, "click_slot", {
        slot: 0,
        mouse_button: 0,
        mode: 0,
      });
      expect(clicked).toMatchObject({ clicked: true, slot: 0 });
      await waitUntil(() => clicks.length > 0, 3000, "session window click");
      expect(clicks[0]).toMatchObject({ slot: 0, mouseButton: 0, mode: 0 });

      const closed = await callTool<{ closed: boolean }>(mcp, "close_window", {});
      expect(closed.closed).toBe(false);
      expect(confirms.some((packet) => packet.teleportId >= 0x4000_0000)).toBe(false);

      // Open a real container window, click it, then close it through the session actions.
      const registry = mineflayerRequire("prismarine-registry")("1.21.4");
      const Item = mineflayerRequire("prismarine-item")(registry);
      const emptySlot = Item.toNotch(null);
      server.write("open_window", {
        windowId: 2,
        inventoryType: 0,
        windowTitle: textComponent("Chest"),
      });
      server.write("window_items", {
        windowId: 2,
        stateId: 7,
        items: Array.from({ length: 27 }, () => emptySlot),
        carriedItem: emptySlot,
      });
      await waitUntil(
        () => service.getSessionRenderService().getActiveHud()?.hud.menu?.id === 2,
        3000,
        "session open window",
      );
      const openWindow = await callTool<{
        source: string;
        open: boolean;
        window: { id: number; title: string; slots: unknown[] } | null;
      }>(mcp, "get_window");
      expect(openWindow).toMatchObject({
        source: "session",
        open: true,
        window: { id: 2, title: "Chest" },
      });
      expect(openWindow.window?.slots.length).toBeGreaterThanOrEqual(27);
      const openWindowWait = await callTool<{
        found: boolean;
        timedOut: boolean;
        alreadyMatched: boolean;
      }>(mcp, "wait_for_window", {
        title: "Chest",
        window_id: 2,
        timeout_ms: 1000,
      });
      expect(openWindowWait).toMatchObject({
        found: true,
        timedOut: false,
        alreadyMatched: true,
      });
      const windowPacket = await callTool<{
        found: boolean;
        packets: Array<{ name: string; direction: string; data?: { windowId?: number } }>;
      }>(mcp, "wait_for_packet", {
        name: "window_items",
        direction: "incoming",
        lookback_ms: 5000,
        timeout_ms: 500,
      });
      expect(windowPacket.found).toBe(true);
      expect(windowPacket.packets[0]).toMatchObject({
        name: "window_items",
        direction: "incoming",
      });
      const menuClick = await callTool<{
        clicked: boolean;
        menu: { id: number; slots: unknown[] } | null;
      }>(mcp, "click_slot", { slot: 0, mouse_button: 0, mode: 0 });
      expect(menuClick.clicked).toBe(true);
      expect(menuClick.menu?.id).toBe(2);
      await waitUntil(() => clicks.some((packet) => packet.windowId === 2), 3000, "menu click");
      const menuPacket = clicks.find((packet) => packet.windowId === 2);
      expect(menuPacket).toMatchObject({ windowId: 2, stateId: 7, slot: 0 });

      // Player-inventory updates (window 0) carry their own state counter and must
      // not overwrite the open container window's state ID.
      server.write("set_slot", {
        windowId: 0,
        stateId: 99,
        slot: 45,
        item: emptySlot,
      });
      await delay(50);
      const stateClick = await callTool<{ clicked: boolean }>(mcp, "click_slot", {
        slot: 0,
        mouse_button: 0,
        mode: 0,
      });
      expect(stateClick.clicked).toBe(true);
      await waitUntil(
        () => clicks.filter((packet) => packet.windowId === 2).length >= 2,
        3000,
        "second menu click",
      );
      const menuClicks = clicks.filter((packet) => packet.windowId === 2);
      expect(menuClicks.at(-1)).toMatchObject({ windowId: 2, stateId: 7, slot: 0 });

      // Drag and double-click modes are valid window_click modes even though
      // prismarine-windows does not implement optimistic local prediction for them.
      const dragClick = await callTool<{ clicked: boolean }>(mcp, "click_slot", {
        slot: -999,
        mouse_button: 0,
        mode: 5,
      });
      expect(dragClick.clicked).toBe(true);
      const doubleClick = await callTool<{ clicked: boolean }>(mcp, "click_slot", {
        slot: 0,
        mouse_button: 0,
        mode: 6,
      });
      expect(doubleClick.clicked).toBe(true);
      await waitUntil(
        () =>
          clicks.some((packet) => packet.mode === 5) && clicks.some((packet) => packet.mode === 6),
        3000,
        "drag and double click packets",
      );
      expect(clicks.find((packet) => packet.mode === 5)).toMatchObject({
        windowId: 2,
        stateId: 7,
        slot: -999,
        mouseButton: 0,
        mode: 5,
      });
      expect(clicks.find((packet) => packet.mode === 6)).toMatchObject({
        windowId: 2,
        stateId: 7,
        slot: 0,
        mouseButton: 0,
        mode: 6,
      });

      const closedMenu = await callTool<{ closed: boolean }>(mcp, "close_window", {});
      expect(closedMenu.closed).toBe(true);
      await waitUntil(
        () => service.getSessionRenderService().getActiveHud()?.hud.menu === null,
        3000,
        "session close window",
      );
      const closedWindowWait = await callTool<{ found: boolean; timedOut: boolean; open: boolean }>(
        mcp,
        "wait_for_window",
        { expect: "closed", timeout_ms: 1000 },
      );
      expect(closedWindowWait).toMatchObject({ found: true, timedOut: false, open: false });
      await waitUntil(
        () => closes.some((packet) => packet.windowId === 2),
        3000,
        "server close window",
      );
      await waitUntil(
        () => clientCloses.some((packet) => packet.windowId === 2),
        3000,
        "client close sync",
      );

      const walked = await callTool<{
        arrived: boolean;
        navigation: { status: string; pathStatus: string | null };
        position: { x: number; y: number; z: number };
      }>(mcp, "walk_to", {
        x: 11,
        y: 64,
        z: 8,
        range: 1,
        parkour: false,
        timeout_ms: 10000,
      });
      expect(walked.arrived).toBe(true);
      expect(walked.navigation.status).toBe("arrived");
      expect(walked.navigation.pathStatus).toBe("success");
      expect(walked.position.x).toBeGreaterThan(9.5);
      const finalState = await callTool<{
        position: { x: number; z: number };
        navigation: { status: string };
      }>(mcp, "get_state");
      expect(finalState.navigation.status).toBe("arrived");
      expect(finalState.position.x).toBeGreaterThan(9.5);

      const stopped = await callTool<{
        stopped: boolean;
        navigation: { status: string };
      }>(mcp, "stop");
      expect(stopped.stopped).toBe(false);
      expect(stopped.navigation.status).toBe("arrived");

      server.write("spawn_entity", {
        entityId: 51,
        objectUUID: "11111111-2222-4333-8444-555555555555",
        type: registry.entitiesByName.zombie.internalId,
        x: 13.5,
        y: 64,
        z: 8.5,
        pitch: 0,
        yaw: 0,
        headPitch: 0,
        objectData: 0,
        velocity: { x: 0, y: 0, z: 0 },
      });
      await delay(150);
      const followed = await callTool<{
        target: { entityId: number; username: string | null };
        navigation: { status: string; goal: { kind: string } };
      }>(mcp, "follow", { entity_id: 51, range: 2, parkour: false });
      expect(followed.target).toMatchObject({ entityId: 51 });
      expect(followed.navigation.status).toBe("following");
      expect(followed.navigation.goal.kind).toBe("follow");
      await delay(200);
      const stoppedFollow = await callTool<{
        stopped: boolean;
        navigation: { status: string };
        controls: string[];
      }>(mcp, "stop");
      expect(stoppedFollow.stopped).toBe(true);
      expect(stoppedFollow.navigation.status).toBe("stopped");
      expect(stoppedFollow.controls).toEqual([]);

      // A held control with duration_ms releases itself and stops movement packets.
      const held = await callTool<{ controls: string[] }>(mcp, "control", {
        control: "forward",
        state: true,
        duration_ms: 180,
      });
      expect(held.controls).toEqual(["forward"]);
      await delay(320);
      const afterHold = await callTool<{ controls: string[] }>(mcp, "get_state");
      expect(afterHold.controls).toEqual([]);
      const positionsAfterRelease = serverPositions.length;
      await delay(160);
      expect(serverPositions.length).toBe(positionsAfterRelease);
    } finally {
      await mcp.close();
      await service.dispose();
    }
  }, 40_000);

  test("drives a 1.20.4 proxied session with action tools", async () => {
    const { service } = setupApp();
    const { client: mcp } = await enableMcp(service);
    const joined = await connectProxiedSession(service, "1.20.4");
    try {
      const server = joined.serverClient as any;
      const rawClient = joined.client as any;
      sendSessionWorldPackets(server, "1.20.4");
      sendSessionInventory(server, "1.20.4");
      await waitUntil(
        () => {
          const snapshot = service.getSessionRenderService().getSnapshot();
          const hud = service.getSessionRenderService().getActiveHud()?.hud;
          return snapshot.ready && hud?.health === 14 && hud.hotbar[5]?.name === "oak_planks";
        },
        8000,
        "1.20.4 session controller readiness",
      );

      const chats: any[] = [];
      const looks: any[] = [];
      const positions: any[] = [];
      const fakePositions: any[] = [];
      const serverHeldSlots: any[] = [];
      const clientHeldSlots: any[] = [];
      const useItems: any[] = [];
      const blockPlaces: any[] = [];
      const blockDigs: any[] = [];
      server.on("use_item", (packet: unknown) => useItems.push(packet));
      server.on("block_place", (packet: unknown) => blockPlaces.push(packet));
      server.on("block_dig", (packet: unknown) => blockDigs.push(packet));
      server.on("chat_message", (packet: unknown) => chats.push(packet));
      server.on("look", (packet: unknown) => looks.push(packet));
      server.on("position_look", (packet: unknown) => positions.push(packet));
      server.on("position", (packet: unknown) => positions.push(packet));
      server.on("held_item_slot", (packet: unknown) => serverHeldSlots.push(packet));
      rawClient.on("position", (packet: unknown) => fakePositions.push(packet));
      rawClient.on("held_item_slot", (packet: unknown) => clientHeldSlots.push(packet));

      const selected = await callTool<{ selectedSlot: number }>(mcp, "select_slot", {
        slot: 5,
      });
      expect(selected.selectedSlot).toBe(5);
      await waitUntil(
        () => serverHeldSlots.length > 0 && clientHeldSlots.length > 0,
        3000,
        "1.20.4 held slot sync",
      );
      expect(serverHeldSlots[0]).toMatchObject({ slotId: 5 });
      expect(clientHeldSlots[0]).toMatchObject({ slot: 5 });
      const sessionPosition = await callTool<{ source: string; position: { x: number } }>(
        mcp,
        "get_position",
      );
      expect(sessionPosition).toMatchObject({ source: "session", position: { x: 8.5 } });

      await callTool(mcp, "use_item", { action: "use" });
      await callTool(mcp, "use_item", { action: "release" });
      await waitUntil(() => useItems.length > 0, 3000, "1.20.4 use_item packet");
      expect(useItems[0]).toMatchObject({ hand: 0 });
      await waitUntil(
        () => blockDigs.some((packet) => packet.status === 5),
        3000,
        "1.20.4 release use_item packet",
      );
      const interacted = await callTool<{ interacted: boolean; block: { name: string } }>(
        mcp,
        "interact_block",
        { x: 8, y: 63, z: 8, face: "top" },
      );
      expect(interacted).toMatchObject({ interacted: true, block: { name: "grass_block" } });
      await waitUntil(() => blockPlaces.length > 0, 3000, "1.20.4 block_place packet");
      expect(blockPlaces[0]).toMatchObject({
        hand: 0,
        location: { x: 8, y: 63, z: 8 },
        direction: 1,
      });
      const broken = await callTool<{ sent: boolean; block: { name: string } }>(
        mcp,
        "break_block",
        { x: 8, y: 63, z: 8 },
      );
      expect(broken).toMatchObject({ sent: true, block: { name: "grass_block" } });
      await waitUntil(
        () => blockDigs.some((packet) => packet.status === 2),
        8000,
        "1.20.4 block_dig finish",
      );

      await callTool(mcp, "chat", { message: "Hello 1.20.4" });
      await waitUntil(() => chats.length > 0, 3000, "1.20.4 chat");
      expect(chats[0]?.message).toBe("Hello 1.20.4");

      await callTool(mcp, "look", { look_at: { x: 18.5, y: 65 + 1.62, z: 8.5 } });
      await waitUntil(() => looks.length > 0 && fakePositions.length > 0, 3000, "1.20.4 look");
      expect(looks[0]?.yaw).toBeCloseTo(270, 0);
      expect(fakePositions[fakePositions.length - 1]).toMatchObject({ x: 8.5, z: 8.5 });

      await callTool(mcp, "control", { control: "forward", state: true });
      await waitUntil(
        () => positions.some((packet) => packet.x > 8.7),
        3000,
        "1.20.4 forward movement",
      );
      rawClient.write("position", { x: 500, y: 200, z: 500, onGround: false });
      await delay(80);
      expect(positions.some((packet) => Math.abs(packet.x - 500) < 1)).toBe(false);
      await callTool(mcp, "control", { control: "forward", state: false });

      const walked = await callTool<{ arrived: boolean; navigation: { status: string } }>(
        mcp,
        "walk_to",
        { x: 11, y: 64, z: 8, range: 1, parkour: false, timeout_ms: 10000 },
      );
      expect(walked.arrived).toBe(true);
      expect(walked.navigation.status).toBe("arrived");
    } finally {
      await mcp.close();
      await service.dispose();
    }
  }, 40_000);

  test("inspects and drives blocks, entities, items, and respawn on a proxied session", async () => {
    const { service } = setupApp();
    const { client: mcp } = await enableMcp(service);
    const joined = await connectProxiedSession(service, "1.21.4");
    try {
      const server = joined.serverClient as any;
      sendSessionWorldPackets(server, "1.21.4");
      sendSessionInventory(server, "1.21.4");
      await waitUntil(
        () => {
          const snapshot = service.getSessionRenderService().getSnapshot();
          const hud = service.getSessionRenderService().getActiveHud()?.hud;
          return snapshot.ready && hud?.health === 14 && hud.hotbar[0]?.name === "ender_pearl";
        },
        8000,
        "session world and inventory readiness",
      );

      const useItems: any[] = [];
      const blockPlaces: any[] = [];
      const blockDigs: any[] = [];
      const useEntities: any[] = [];
      const clientCommands: any[] = [];
      server.on("use_item", (packet: unknown) => useItems.push(packet));
      server.on("block_place", (packet: unknown) => blockPlaces.push(packet));
      server.on("block_dig", (packet: unknown) => blockDigs.push(packet));
      server.on("use_entity", (packet: unknown) => useEntities.push(packet));
      server.on("client_command", (packet: unknown) => clientCommands.push(packet));

      const grass = await callTool<{
        source: string;
        loaded: boolean;
        block: { name: string; position: { x: number; y: number; z: number } };
      }>(mcp, "get_block", { x: 8, y: 63, z: 8 });
      expect(grass).toMatchObject({
        source: "session",
        loaded: true,
        block: { name: "grass_block", position: { x: 8, y: 63, z: 8 } },
      });
      const unloaded = await callTool<{ loaded: boolean; block: null }>(mcp, "get_block", {
        x: 100,
        y: 64,
        z: 100,
      });
      expect(unloaded).toMatchObject({ loaded: false, block: null });
      const found = await callTool<{
        source: string;
        count: number;
        blocks: Array<{ name: string }>;
      }>(mcp, "find_blocks", { name: "stone", max_distance: 8, limit: 4 });
      expect(found.source).toBe("session");
      expect(found.count).toBeGreaterThan(0);
      expect(found.blocks.every((block) => block.name === "stone")).toBe(true);

      const registry = mineflayerRequire("prismarine-registry")("1.21.4");
      server.write("spawn_entity", {
        entityId: 51,
        objectUUID: "11111111-2222-4333-8444-555555555555",
        type: registry.entitiesByName.zombie.internalId,
        x: 13.5,
        y: 64,
        z: 8.5,
        pitch: 0,
        yaw: 0,
        headPitch: 0,
        objectData: 0,
        velocity: { x: 0, y: 0, z: 0 },
      });
      await waitUntil(
        () =>
          service
            .getSessionRenderService()
            .getNearbyEntities()
            .some((entity) => entity.id === 51),
        3000,
        "proxied zombie entity",
      );
      const entity = await callTool<{
        source: string;
        found: boolean;
        entity: { id: number; name: string; category: string; velocity: unknown };
      }>(mcp, "get_entity", { entity_id: 51 });
      expect(entity).toMatchObject({
        source: "session",
        found: true,
        entity: { id: 51, name: "zombie", category: "living" },
      });

      const used = await callTool<{
        source: string;
        action: string;
        hand: string;
        using: boolean;
      }>(mcp, "use_item", { action: "use" });
      expect(used).toMatchObject({ source: "session", action: "use", hand: "main", using: true });
      await waitUntil(() => useItems.length === 1, 3000, "proxied use_item packet");
      expect(useItems[0]).toMatchObject({ hand: 0 });
      const timedUse = await callTool<{ durationMs: number | null }>(mcp, "use_item", {
        action: "use",
        duration_ms: 100,
      });
      expect(timedUse.durationMs).toBe(100);
      await waitUntil(() => useItems.length === 2, 3000, "second proxied use_item packet");
      await delay(180);
      expect(blockDigs.some((packet) => packet.status === 5)).toBe(true);
      await callTool(mcp, "use_item", { action: "release" });
      await waitUntil(
        () => blockDigs.filter((packet) => packet.status === 5).length >= 2,
        3000,
        "proxied release use_item packet",
      );

      const interacted = await callTool<{
        source: string;
        interacted: boolean;
        face: string;
        hand: string;
        block: { name: string };
      }>(mcp, "interact_block", { x: 8, y: 63, z: 8, face: "top" });
      expect(interacted).toMatchObject({
        source: "session",
        interacted: true,
        face: "top",
        hand: "main",
        block: { name: "grass_block" },
      });
      await waitUntil(() => blockPlaces.length === 1, 3000, "proxied interact_block packet");
      expect(blockPlaces[0]).toMatchObject({
        hand: 0,
        location: { x: 8, y: 63, z: 8 },
        direction: 1,
      });

      await callTool(mcp, "select_slot", { slot: 2 });
      const placed = await callTool<{
        source: string;
        position: { x: number; y: number; z: number };
        supportPosition: { x: number; y: number; z: number };
        face: string;
        support: { name: string };
        sent: boolean;
      }>(mcp, "place_block", { x: 8, y: 64, z: 8, against: "bottom" });
      expect(placed).toMatchObject({
        source: "session",
        position: { x: 8, y: 64, z: 8 },
        supportPosition: { x: 8, y: 63, z: 8 },
        face: "top",
        support: { name: "grass_block" },
        sent: true,
      });
      await waitUntil(() => blockPlaces.length === 2, 3000, "proxied place_block packet");
      expect(blockPlaces[1]).toMatchObject({
        hand: 0,
        location: { x: 8, y: 63, z: 8 },
        direction: 1,
      });

      const broken = await callTool<{
        source: string;
        sent: boolean;
        block: { name: string };
        face: string;
        waitedMs: number;
      }>(mcp, "break_block", { x: 8, y: 63, z: 8 });
      expect(broken).toMatchObject({
        source: "session",
        sent: true,
        block: { name: "grass_block" },
        face: "top",
      });
      expect(broken.waitedMs).toBeGreaterThanOrEqual(0);
      await waitUntil(
        () => blockDigs.some((packet) => packet.status === 0 && packet.location?.y === 63),
        3000,
        "proxied block_dig start",
      );
      await waitUntil(
        () => blockDigs.some((packet) => packet.status === 2 && packet.location?.y === 63),
        8000,
        "proxied block_dig finish",
      );

      const attacked = await callTool<{ source: string; entityId: number; sent: boolean }>(
        mcp,
        "attack_entity",
        { entity_id: 51 },
      );
      expect(attacked).toMatchObject({ source: "session", entityId: 51, sent: true });
      await waitUntil(() => useEntities.length >= 1, 3000, "proxied attack packet");
      expect(useEntities[0]).toMatchObject({ target: 51, mouse: 1 });
      const entityInteraction = await callTool<{
        source: string;
        entityId: number;
        hand: string;
        sent: boolean;
      }>(mcp, "interact_entity", { entity_id: 51, hand: "offhand" });
      expect(entityInteraction).toMatchObject({
        source: "session",
        entityId: 51,
        hand: "offhand",
        sent: true,
      });
      await waitUntil(() => useEntities.length >= 2, 3000, "proxied interact entity packet");
      expect(useEntities[1]).toMatchObject({ target: 51, mouse: 0, hand: 1 });

      const aliveRespawn = await callTool<{ sent: boolean; aliveBefore: boolean }>(mcp, "respawn", {
        force: false,
      });
      expect(aliveRespawn).toMatchObject({ source: "session", sent: false, aliveBefore: true });
      server.write("update_health", { health: 0, food: 0, foodSaturation: 0 });
      await waitUntil(
        () => service.getSessionRenderService().getSnapshot().health === 0,
        3000,
        "proxied death health",
      );
      const deadRespawn = await callTool<{ sent: boolean; aliveBefore: boolean }>(mcp, "respawn", {
        force: false,
      });
      expect(deadRespawn).toMatchObject({ sent: true, aliveBefore: false });
      await waitUntil(() => clientCommands.length === 1, 3000, "proxied respawn command");
      expect(clientCommands[0]).toMatchObject({ actionId: "perform_respawn" });

      const proxySyntax = await callTool<{
        version: string;
        name: string;
        direction: string;
        sendable: boolean;
      }>(mcp, "get_syntax_packet", { name: "system_chat", direction: "incoming" });
      expect(proxySyntax).toMatchObject({
        version: "1.21.4",
        name: "system_chat",
        direction: "incoming",
        sendable: false,
      });
      const sentPacket = await callTool<{
        source: string;
        name: string;
        sent: boolean;
        validated: boolean;
        version: string;
        warnings: string[];
      }>(mcp, "send_packet", { name: "client_command", data: { actionId: "request_stats" } });
      expect(sentPacket).toMatchObject({
        source: "session",
        name: "client_command",
        sent: true,
        validated: true,
        version: "1.21.4",
      });
      expect(sentPacket.warnings.length).toBeGreaterThan(0);
      await waitUntil(() => clientCommands.length === 2, 3000, "proxied validated packet");
      expect(clientCommands[1]).toMatchObject({ actionId: "request_stats" });
      const invalidPacket = await mcp.callTool({
        name: "send_packet",
        arguments: { name: "client_command", data: { actionId: "not_an_action" } },
      });
      expect(invalidPacket.isError).toBe(true);
      expect(errorCode(invalidPacket)).toBe("invalid_packet_syntax");
      await delay(80);
      expect(clientCommands).toHaveLength(2);
      const unsafePacket = await callTool<{
        source: string;
        name: string;
        sent: boolean;
        validated: boolean;
      }>(mcp, "send_unsafe_packet", {
        name: "client_command",
        data: { actionId: "not_an_action" },
      });
      expect(unsafePacket).toMatchObject({
        source: "session",
        name: "client_command",
        sent: true,
        validated: false,
      });
      await waitUntil(() => clientCommands.length === 3, 3000, "proxied unsafe packet");

      const invalidSequence = await mcp.callTool({
        name: "send_packet_sequence",
        arguments: {
          packets: [
            { name: "client_command", data: { actionId: "request_stats" } },
            { name: "client_command", data: { actionId: "not_an_action" } },
          ],
        },
      });
      expect(invalidSequence.isError).toBe(true);
      expect(errorCode(invalidSequence)).toBe("invalid_packet_syntax");
      await delay(80);
      expect(clientCommands).toHaveLength(3);
      const sequence = await callTool<{
        source: string;
        username: string;
        version: string;
        ok: boolean;
        total: number;
        sent: number;
        failed: number;
        skipped: number;
        waitedMs: number;
        warnings: string[];
        steps: Array<{ status: string; sent: boolean; packetId: number | null; delayMs: number }>;
      }>(mcp, "send_packet_sequence", {
        packets: [
          { name: "client_command", data: { actionId: "request_stats" } },
          {
            name: "client_command",
            data: { actionId: "request_stats" },
            delay_ms: 30,
          },
        ],
        stop_on_error: false,
      });
      expect(sequence).toMatchObject({
        source: "session",
        username: "SessionUser",
        version: "1.21.4",
        ok: true,
        total: 2,
        sent: 2,
        failed: 0,
        skipped: 0,
      });
      expect(sequence.steps.map((step) => step.status)).toEqual(["sent", "sent"]);
      expect(sequence.steps[1]).toMatchObject({ delayMs: 30, sent: true });
      expect(sequence.steps.every((step) => typeof step.packetId === "number")).toBe(true);
      expect(sequence.waitedMs).toBeGreaterThanOrEqual(25);
      expect(sequence.warnings.length).toBeGreaterThan(0);
      await waitUntil(() => clientCommands.length === 5, 3000, "proxied packet sequence");
      expect(clientCommands[3]).toMatchObject({ actionId: "request_stats" });
      expect(clientCommands[4]).toMatchObject({ actionId: "request_stats" });

      const rawCommandCount = clientCommands.length;
      const rawSent = await callTool<{
        source: string;
        name: string;
        sent: boolean;
        validated: boolean;
        raw: boolean;
        rawBytes: number;
        rawHex: string;
      }>(mcp, "send_unsafe_packet", { raw_hex: "0a01" });
      expect(rawSent).toMatchObject({
        source: "session",
        name: "raw_payload",
        sent: true,
        validated: false,
        raw: true,
        rawBytes: 2,
        rawHex: "0a01",
      });
      await waitUntil(
        () => clientCommands.length === rawCommandCount + 1,
        3000,
        "proxied raw payload injection",
      );
      expect(clientCommands.at(-1)).toMatchObject({ actionId: "request_stats" });
      const rawEvents = await callTool<{
        packets: Array<{
          name: string;
          data?: { rawInjection?: boolean };
          rawHex: string;
          provenance?: { reason?: string };
        }>;
      }>(mcp, "get_session_packets", {
        name: "client_command",
        direction: "outgoing",
        order: "newest",
        include_raw_hex: true,
        limit: 10,
      });
      const rawCapture = rawEvents.packets.find((packet) => packet.data?.rawInjection === true);
      expect(rawCapture).toMatchObject({
        rawHex: "0a01",
        provenance: { reason: "raw_injection" },
      });

      const presentEntity = await callTool<{
        found: boolean;
        alreadyMatched: boolean;
        entities: Array<{ id: number }>;
      }>(mcp, "wait_for_entity", {
        entity_id: 51,
        expect: "present",
        timeout_ms: 1000,
      });
      expect(presentEntity).toMatchObject({
        found: true,
        alreadyMatched: true,
        entities: [{ id: 51 }],
      });
      const changedEntityPromise = callTool<{
        found: boolean;
        timedOut: boolean;
        entities: Array<{ id: number }>;
      }>(mcp, "wait_for_entity", {
        entity_id: 51,
        expect: "changed",
        timeout_ms: 3000,
      });
      await delay(100);
      server.write("rel_entity_move", {
        entityId: 51,
        dX: 1000,
        dY: 0,
        dZ: 0,
        onGround: true,
      });
      const changedEntity = await changedEntityPromise;
      expect(changedEntity).toMatchObject({
        found: true,
        timedOut: false,
        entities: [{ id: 51 }],
      });
      const absentEntityPromise = callTool<{ found: boolean; timedOut: boolean }>(
        mcp,
        "wait_for_entity",
        { entity_id: 51, expect: "absent", timeout_ms: 3000 },
      );
      await delay(100);
      server.write("entity_destroy", { entityIds: [51] });
      expect(await absentEntityPromise).toMatchObject({ found: true, timedOut: false });

      const presentBlock = await callTool<{
        found: boolean;
        alreadyMatched: boolean;
        block: { name: string };
      }>(mcp, "wait_for_block", {
        x: 8,
        y: 63,
        z: 8,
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
        block: { name: string };
      }>(mcp, "wait_for_block", {
        x: 8,
        y: 63,
        z: 8,
        expect: "changed",
        timeout_ms: 3000,
      });
      await delay(100);
      server.write("block_change", {
        location: { x: 8, y: 63, z: 8 },
        type: 0,
      });
      const changedBlock = await changedBlockPromise;
      expect(changedBlock).toMatchObject({
        found: true,
        timedOut: false,
        block: { name: "air" },
      });
    } finally {
      await mcp.close();
      await service.dispose();
    }
  }, 40_000);

  test("rejects bot launch while a proxy session exists and refuses to start listening while a bot is active", async () => {
    const { service, fixtures } = setupApp({ withFakeBot: true });
    const { client: mcp } = await enableMcp(service);
    const joined = await connectProxiedSession(service);
    try {
      const blocked = await mcp.callTool({
        name: "launch_bot",
        arguments: {
          host: "127.0.0.1",
          port: 25565,
          username: "ProbeBot",
          version: "1.21.4",
        },
      });
      expect(blocked.isError).toBe(true);
      expect(errorCode(blocked)).toBe("session_active");
      expect(toolText(blocked)).toContain("one Minecraft session per window");
      expect(fixtures.length).toBe(0);

      (joined.client as unknown as { end: () => void }).end();
      await service.stopListening();
      await delay(100);

      // A listening proxy with no client also owns the window's session slot.
      const listenPort = await getFreePort();
      service.updateSettings({
        ...service.getSettings(),
        targetHost: "127.0.0.1",
        targetPort: 25565,
        listenPort,
        version: "1.21.4",
      });
      const listening = await service.startListening(service.getSettings());
      expect(listening.ok).toBe(true);
      const blockedIdle = await mcp.callTool({
        name: "launch_bot",
        arguments: {
          host: "127.0.0.1",
          port: 25565,
          username: "ProbeBot",
          version: "1.21.4",
        },
      });
      expect(blockedIdle.isError).toBe(true);
      expect(errorCode(blockedIdle)).toBe("session_active");
      expect(fixtures.length).toBe(0);
      await service.stopListening();

      const launched = await callTool<{ bot: { state: string } }>(mcp, "launch_bot", {
        host: "127.0.0.1",
        port: 25565,
        username: "ProbeBot",
        version: "1.21.4",
      });
      expect(launched.bot.state).toBe("ready");

      const listenWhileBot = await service.startListening(service.getSettings());
      expect(listenWhileBot.ok).toBe(false);
      if (!listenWhileBot.ok) {
        expect(listenWhileBot.error.code).toBe("session_active");
        expect(listenWhileBot.error.message).toContain("one Minecraft session per window");
        expect(listenWhileBot.error.message).toContain("ProbeBot");
      }

      const mcpStartBlocked = await mcp.callTool({
        name: "start_listening",
        arguments: { settings: service.getSettings() },
      });
      expect(mcpStartBlocked.isError).toBe(true);
      expect(errorCode(mcpStartBlocked)).toBe("session_active");

      await callTool(mcp, "disconnect_bot");
      const listenAfterDisconnect = await service.startListening(service.getSettings());
      expect(listenAfterDisconnect.ok).toBe(true);
      await service.stopListening();
    } finally {
      await mcp.close();
      await service.dispose();
    }
  }, 40_000);
});
