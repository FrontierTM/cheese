// WebStorm's ES6UnusedImports false-positives on `test` when a literal contains the word "test".
//noinspection ES6UnusedImports
import { describe, expect, test } from "bun:test";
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
    const { service } = setupApp();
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

      const shotRaw = await mcp.callTool({
        name: "session_screenshot",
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

      // Generic screenshot and bot_screenshot fall back to the session.
      const genericRaw = await mcp.callTool({
        name: "screenshot",
        arguments: { width: 320, height: 180, include_hud: false },
      });
      expect(genericRaw.isError).not.toBe(true);
      expect(decodePngBlock(genericRaw).metadata).toMatchObject({
        source: "session",
        username: "SessionUser",
      });
      const fallbackRaw = await mcp.callTool({
        name: "bot_screenshot",
        arguments: { width: 320, height: 180, include_hud: false },
      });
      expect(fallbackRaw.isError).not.toBe(true);
      expect(decodePngBlock(fallbackRaw).metadata).toMatchObject({
        source: "session",
        username: "SessionUser",
      });

      const panoramaRaw = await mcp.callTool({
        name: "session_panorama",
        arguments: { width: 160, height: 90, faces: 4, include_hud: false, view_distance: 2 },
      });
      expect(panoramaRaw.isError).not.toBe(true);
      const panorama = decodePngBlock(panoramaRaw);
      expect(panorama.png.width).toBe(640);
      expect(panorama.png.height).toBe(90);
      expect(panorama.metadata).toMatchObject({ source: "session", faces: 4 });

      const sessionHud = await callTool<{ hud: { health: number; chat: Array<{ text: string }> } }>(
        mcp,
        "get_session_hud",
      );
      expect(sessionHud.hud.health).toBe(14);
      expect(sessionHud.hud.chat.map((entry) => entry.text)).toContain("Hello proxied session!");

      const sessionState = await callTool<{ active: boolean; ready: boolean; hud: unknown }>(
        mcp,
        "get_session_state",
      );
      expect(sessionState).toMatchObject({ active: true, ready: true });
      expect(sessionState.hud).not.toBeNull();

      // Ending the proxy session clears the observer and session tools report it.
      await service.stopListening();
      await waitUntil(
        () => !service.getSessionRenderService().hasActiveSession(),
        3000,
        "session observer cleanup",
      );
      const missingRaw = await mcp.callTool({ name: "session_screenshot", arguments: {} });
      expect(missingRaw.isError).toBe(true);
      expect(errorCode(missingRaw)).toBe("session_not_active");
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
        name: "session_screenshot",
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
