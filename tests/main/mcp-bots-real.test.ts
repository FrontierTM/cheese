// WebStorm's ES6UnusedImports false-positives on `test` when a literal contains the word "test".
//noinspection ES6UnusedImports
import { describe, expect, test } from "bun:test";
import { createRequire } from "node:module";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { generateMcpAuthToken } from "@shared/settings/mcp";
import mc from "minecraft-protocol";
import { PNG } from "pngjs";
import nbt from "prismarine-nbt";
import { AppService } from "@/main/app/AppService";
import { fillFlatTerrain } from "../support/botFixtures";
import { delay, getFreePort, makeTempDir } from "../support/helpers";
import { registerTestResources } from "../support/testResources";

const { cleanups } = registerTestResources();

const require = createRequire(import.meta.url);
const mineflayerRequire = createRequire(require.resolve("mineflayer"));
const { Vec3 } = mineflayerRequire("vec3") as {
  Vec3: new (x: number, y: number, z: number) => any;
};

function buildFlatChunk(registry: any) {
  const Chunk = mineflayerRequire("prismarine-chunk")(registry);
  const chunk = new Chunk({ minY: -64, worldHeight: 384 });
  fillFlatTerrain(
    chunk,
    registry.blocksByName.stone.defaultState,
    registry.blocksByName.grass_block.defaultState,
  );
  const oak = registry.blocksByName.oak_log.defaultState;
  for (let y = 64; y < 72; y += 1) chunk.setBlockStateId(new Vec3(5, y, 4), oak);
  return chunk;
}

function textComponent(text: string) {
  return nbt.comp({ text: nbt.string(text) });
}

async function startRealBotServer(version: string, options: { withPlayer?: boolean } = {}) {
  const registry = mineflayerRequire("prismarine-registry")(version);
  const chunk = buildFlatChunk(registry);
  const light = chunk.dumpLight();
  const activity = { chats: [] as string[], connections: 0, disconnects: 0 };
  const server = mc.createServer({
    version,
    "online-mode": false,
    host: "127.0.0.1",
    port: 0,
    keepAlive: false,
    hideErrors: true,
  });
  server.on("error", () => undefined);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const port = (
    server as unknown as { socketServer: { address(): { port: number } } }
  ).socketServer.address().port;
  let firstClient: any = null;
  server.on("login", (client: any) => {
    activity.connections += 1;
    if (!firstClient) firstClient = client;
    client.on("end", () => {
      activity.disconnects += 1;
    });
    client.on("error", () => undefined);
    client.on("chat_message", (packet: { message?: string }) => {
      if (packet.message) activity.chats.push(packet.message);
    });
    setTimeout(() => {
      try {
        client.write("login", {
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
        client.write("position", {
          x: 8.5,
          y: 65,
          z: 8.5,
          yaw: 0.25,
          pitch: 0.05,
          flags: 0,
          teleportId: 1,
        });
        client.write("map_chunk", {
          x: 0,
          z: 0,
          heightmaps: nbt.comp({
            MOTION_BLOCKING: nbt.longArray(new Array(37).fill(0n)),
          }),
          chunkData: chunk.dump(),
          blockEntities: [],
          skyLightMask: light.skyLightMask,
          blockLightMask: light.blockLightMask,
          emptySkyLightMask: light.emptySkyLightMask,
          emptyBlockLightMask: light.emptyBlockLightMask,
          skyLight: light.skyLight,
          blockLight: light.blockLight,
        });
        client.write("update_time", { age: 0n, time: 6000n });
        client.write("update_health", { health: 14, food: 13, foodSaturation: 2 });
        client.write("experience", { experienceBar: 0.6, level: 3, totalExperience: 42 });
        setTimeout(() => {
          try {
            client.write("system_chat", {
              content: textComponent("Hello RealBot!"),
              isActionBar: false,
            });
            client.write("system_chat", {
              content: textComponent("Mana 42/100"),
              isActionBar: true,
            });
            client.write("boss_bar", {
              entityUUID: "11111111-2222-4333-8444-555555555555",
              action: 0,
              title: textComponent("Ender Dragon"),
              health: 0.75,
              color: 0,
              dividers: 0,
              flags: 0,
            });
            client.write("scoreboard_objective", {
              name: "side",
              action: 0,
              displayText: textComponent("Arena"),
              type: 0,
            });
            client.write("scoreboard_display_objective", { position: 1, name: "side" });
            client.write("scoreboard_score", {
              itemName: "Kills",
              scoreName: "side",
              value: 5,
            });
            client.write("playerlist_header", {
              header: textComponent("Real Server"),
              footer: textComponent("play.example"),
            });
            const spawnEntity = (
              entityId: number,
              type: number,
              x: number,
              y: number,
              z: number,
              objectData = 0,
            ) =>
              client.write("spawn_entity", {
                entityId,
                objectUUID: `11111111-2222-4333-8444-${String(entityId).padStart(12, "0")}`,
                type,
                x,
                y,
                z,
                pitch: 0,
                yaw: 0,
                headPitch: 0,
                objectData,
                velocity: { x: 0, y: 0, z: 0 },
              });
            // The bot is facing south (+Z); place packet-spawned entities in front of it.
            spawnEntity(
              50,
              registry.entitiesByName.falling_block.internalId,
              7.6,
              65.4,
              11.4,
              registry.blocksByName.gravel.defaultState,
            );
            spawnEntity(51, registry.entitiesByName.zombie.internalId, 9.2, 64, 11.2);
            client.write("entity_metadata", {
              entityId: 51,
              metadata: [
                { key: 2, type: "optional_component", value: textComponent("Real Zombie") },
                { key: 3, type: "boolean", value: true },
              ],
            });
            spawnEntity(52, registry.entitiesByName.block_display.internalId, 7.0, 64.6, 11.4);
            client.write("entity_metadata", {
              entityId: 52,
              metadata: [
                { key: 11, type: "vector3", value: { x: 0, y: 0.2, z: 0 } },
                { key: 12, type: "vector3", value: { x: 0.55, y: 0.55, z: 0.55 } },
                {
                  key: 23,
                  type: "block_state",
                  value: registry.blocksByName.diamond_block.defaultState,
                },
              ],
            });
            spawnEntity(53, registry.entitiesByName.text_display.internalId, 8.4, 66.2, 11.6);
            client.write("entity_metadata", {
              entityId: 53,
              metadata: [
                { key: 12, type: "vector3", value: { x: 0.8, y: 0.8, z: 0.8 } },
                { key: 15, type: "byte", value: 3 },
                { key: 23, type: "component", value: textComponent("Real Text Display") },
                { key: 24, type: "int", value: 200 },
                { key: 25, type: "int", value: 0x50101020 },
                { key: 26, type: "byte", value: -1 },
                { key: 27, type: "byte", value: 1 },
              ],
            });
            client.write("spawn_position", {
              location: { x: 8, y: 65, z: 8 },
              angle: 0,
            });
            if (options.withPlayer) {
              const playerUuid = "22222222-3333-4444-8555-666666666666";
              client.write("player_info", {
                action: { _value: 1, add_player: true },
                data: [
                  {
                    uuid: playerUuid,
                    player: { name: "Follower", properties: [] },
                  },
                ],
              });
              client.write("spawn_entity", {
                entityId: 60,
                objectUUID: playerUuid,
                type: registry.entitiesByName.player.internalId,
                x: 11.5,
                y: 64,
                z: 8.5,
                pitch: 0,
                yaw: 0,
                headPitch: 0,
                objectData: 0,
                velocity: { x: 0, y: 0, z: 0 },
              });
            }
          } catch {
            // The test may have disconnected already.
          }
        }, 120);
      } catch {
        // The client may have disconnected before this timer fired.
      }
    }, 60);
  });
  return {
    server,
    port,
    activity,
    close() {
      try {
        server.close();
      } catch {
        // Already closed.
      }
      try {
        firstClient?.end("test complete");
      } catch {
        // Already ended.
      }
    },
  };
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

describe("MCP bots against a real Mineflayer connection", () => {
  test("launches a real Mineflayer bot, receives packet HUD state, chats, and renders the world", async () => {
    const root = makeTempDir("mcp-real-bot");
    cleanups.push(root);
    const mock = await startRealBotServer("1.20.4");
    const service = new AppService({
      dataDir: `${root}/data`,
      downloadsDir: `${root}/downloads`,
      emit: () => undefined,
      configWatchIntervalMs: 0,
    });
    const port = await getFreePort();
    const token = generateMcpAuthToken();
    const enabled = await service.updatePreferences({
      ...service.getPreferences(),
      mcp: { enabled: true, port, authToken: token },
    });
    expect(enabled.ok).toBe(true);
    if (!enabled.ok) return;
    const url = enabled.data.mcpStatus.url!;
    const client = new Client({ name: "cheese-mcp-real-bot-test", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(url), {
      authProvider: { token: async () => token },
    });
    await client.connect(transport);
    try {
      const launched = await callTool<{
        bot: { id: string; state: string; username: string; version: string; auth: string };
      }>(client, "launch_bot", {
        host: "127.0.0.1",
        port: mock.port,
        username: "RealBot",
        version: "1.20.4",
        spawn_timeout_ms: 15000,
      });
      expect(launched.bot).toMatchObject({
        state: "ready",
        username: "RealBot",
        version: "1.20.4",
        auth: "offline",
      });
      const botId = launched.bot.id;

      // Wait for the delayed HUD packets to reach Mineflayer.
      let state: any = null;
      for (let attempt = 0; attempt < 80; attempt += 1) {
        state = await callTool(client, "get_bot_state", { id: botId });
        if (
          state.hud.chat.some((entry: { text: string }) => entry.text.includes("Hello RealBot!")) &&
          state.hud.bossBars.length > 0 &&
          state.hud.scoreboard.sidebar?.items.length > 0
        ) {
          break;
        }
        await delay(50);
      }
      expect(state.hud.chat.map((entry: { text: string }) => entry.text)).toContain(
        "Hello RealBot!",
      );
      expect(state.hud.actionBar?.text).toBe("Mana 42/100");
      expect(state.hud.bossBars[0]).toMatchObject({
        title: "Ender Dragon",
        health: 0.75,
        color: "pink",
      });
      expect(state.hud.scoreboard.sidebar).toMatchObject({ title: "Arena" });
      expect(state.hud.scoreboard.sidebar.items).toEqual([
        expect.objectContaining({ name: "Kills", value: 5 }),
      ]);
      expect(state.hud.health).toBe(14);
      expect(state.hud.food).toBe(13);
      expect(state.hud.experience.level).toBe(3);
      expect(state.hud.tabList.header).toBe("Real Server");
      expect(state.hud.tabList.footer).toBe("play.example");
      expect(state.hud.world).toMatchObject({
        version: "1.20.4",
        dimension: "overworld",
        gameMode: "survival",
      });
      expect(state.bot.position).toMatchObject({ x: 8.5, z: 8.5 });
      expect(state.render.engine).toBe("raster");
      expect(state.nearbyEntities).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: "zombie",
            category: "living",
            nameTag: "Real Zombie",
          }),
          expect.objectContaining({ name: "falling_block", category: "falling_block" }),
          expect.objectContaining({ name: "block_display", category: "display" }),
          expect.objectContaining({ name: "text_display", category: "display" }),
        ]),
      );

      const shotResult = await client.callTool({
        name: "bot_screenshot",
        arguments: { id: botId, width: 640, height: 360, include_hud: true, view_distance: 2 },
      });
      expect(shotResult.isError).not.toBe(true);
      const imageBlock = shotResult.content.find((entry) => entry.type === "image");
      if (imageBlock?.type !== "image") throw new Error("Screenshot result had no image block");
      expect(imageBlock.mimeType).toBe("image/png");
      const image = Buffer.from(imageBlock.data, "base64");
      const png = PNG.sync.read(image);
      expect(png.width).toBe(640);
      expect(png.height).toBe(360);
      const colors = new Set<number>();
      for (let index = 0; index < png.data.length; index += 4 * 101) {
        colors.add(
          ((png.data[index] ?? 0) << 16) |
            ((png.data[index + 1] ?? 0) << 8) |
            (png.data[index + 2] ?? 0),
        );
      }
      expect(colors.size).toBeGreaterThan(20);
      const textBlock = shotResult.content.find((entry) => entry.type === "text");
      const metadata = JSON.parse(textBlock?.type === "text" ? textBlock.text : "{}") as {
        hud: { surfaces: string[] };
        entities: {
          included: boolean;
          reason: string | null;
          rendered: number;
          nametags: number;
          displayEntities: number;
          physicsEntities: number;
          proxies: number;
          textDisplays: number;
        };
        position: { x: number; z: number };
      };
      expect(metadata.hud.surfaces).toEqual(
        expect.arrayContaining([
          "bossBars",
          "scoreboard",
          "actionBar",
          "chat",
          "hotbar",
          "statusBars",
          "crosshair",
        ]),
      );
      expect(metadata.entities).toMatchObject({
        included: true,
        rendered: 4,
        nametags: 1,
        displayEntities: 2,
        physicsEntities: 1,
        textDisplays: 1,
      });
      expect(metadata.position).toMatchObject({ x: 8.5, z: 8.5 });

      const chatResult = await callTool<{ bot: { username: string } }>(client, "get_bot_state", {
        id: botId,
      });
      expect(chatResult.bot.username).toBe("RealBot");
      await callTool(client, "bot_chat", { id: botId, message: "Hello from Cheese MCP" });
      for (let attempt = 0; attempt < 40 && mock.activity.chats.length === 0; attempt += 1) {
        await delay(50);
      }
      expect(mock.activity.chats).toContain("Hello from Cheese MCP");

      const disconnected = await callTool<{ disconnected: boolean }>(client, "disconnect_bot", {
        id: botId,
      });
      expect(disconnected).toMatchObject({ disconnected: true });
      for (let attempt = 0; attempt < 40 && mock.activity.disconnects === 0; attempt += 1) {
        await delay(50);
      }
      expect(mock.activity.connections).toBe(1);
    } finally {
      await client.close();
      await service.dispose();
      mock.close();
    }
  }, 30_000);

  test("walks with A* pathfinding, follows a player, stops, and rejects unknown follow targets", async () => {
    const root = makeTempDir("mcp-real-walk");
    cleanups.push(root);
    const mock = await startRealBotServer("1.20.4", { withPlayer: true });
    const service = new AppService({
      dataDir: `${root}/data`,
      downloadsDir: `${root}/downloads`,
      emit: () => undefined,
      configWatchIntervalMs: 0,
    });
    const port = await getFreePort();
    const token = generateMcpAuthToken();
    const enabled = await service.updatePreferences({
      ...service.getPreferences(),
      mcp: { enabled: true, port, authToken: token },
    });
    expect(enabled.ok).toBe(true);
    if (!enabled.ok) return;
    const url = enabled.data.mcpStatus.url!;
    const client = new Client({ name: "cheese-mcp-walk-test", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(url), {
      authProvider: { token: async () => token },
    });
    await client.connect(transport);
    try {
      const launched = await callTool<{ bot: { id: string; state: string } }>(
        client,
        "launch_bot",
        {
          host: "127.0.0.1",
          port: mock.port,
          username: "WalkerBot",
          version: "1.20.4",
          spawn_timeout_ms: 15000,
        },
      );
      expect(launched.bot.state).toBe("ready");
      const botId = launched.bot.id;
      await delay(350);

      const initial = await callTool<{
        bot: { position: { x: number; y: number; z: number } };
        navigation: { status: string };
        controls: string[];
      }>(client, "get_bot_state", { id: botId });
      expect(initial.navigation.status).toBe("idle");
      expect(initial.controls).toEqual([]);

      const targetX = Math.round(initial.bot.position.x) - 3;
      const targetY = Math.floor(initial.bot.position.y);
      const targetZ = Math.round(initial.bot.position.z);
      const walked = await callTool<{
        arrived: boolean;
        timedOut: boolean;
        stopped: boolean;
        navigation: {
          status: string;
          goal: { kind: string; x: number; y: number; z: number; range: number };
          pathStatus: string | null;
          pathLength: number | null;
        };
        position: { x: number; y: number; z: number };
      }>(client, "bot_walk_to", {
        id: botId,
        x: targetX,
        y: targetY,
        z: targetZ,
        range: 0.5,
        parkour: false,
        sprint: true,
        timeout_ms: 15000,
      });
      expect(walked.arrived).toBe(true);
      expect(walked.timedOut).toBe(false);
      expect(walked.stopped).toBe(false);
      expect(walked.navigation.status).toBe("arrived");
      expect(walked.navigation.goal).toMatchObject({
        kind: "near",
        x: targetX,
        y: targetY,
        z: targetZ,
        range: 0.5,
      });
      expect(walked.navigation.pathStatus).toBe("success");
      expect(
        Math.hypot(
          walked.position.x - initial.bot.position.x,
          walked.position.z - initial.bot.position.z,
        ),
      ).toBeGreaterThan(2);

      const started = await callTool<{
        navigation: { status: string; goal: { kind: string } };
      }>(client, "bot_walk_to", {
        id: botId,
        x: initial.bot.position.x,
        y: targetY,
        z: initial.bot.position.z,
        range: 1,
        wait: false,
        timeout_ms: 5000,
      });
      expect(started.navigation.status).toBe("walking");
      expect(started.navigation.goal.kind).toBe("near");

      const stopped = await callTool<{
        stopped: boolean;
        navigation: { status: string };
        controls: string[];
      }>(client, "bot_stop", { id: botId });
      expect(stopped.stopped).toBe(true);
      expect(stopped.navigation.status).toBe("stopped");
      expect(stopped.controls).toEqual([]);
      const afterStop = await callTool<{
        navigation: { status: string };
        controls: string[];
      }>(client, "get_bot_state", { id: botId });
      expect(afterStop.navigation.status).toBe("stopped");
      expect(afterStop.controls).toEqual([]);

      const followed = await callTool<{
        target: { username: string | null; entityId: number };
        navigation: {
          status: string;
          goal: { kind: string; username: string | null; range: number };
        };
        position: { x: number; z: number };
      }>(client, "bot_follow", {
        id: botId,
        username: "Follower",
        range: 2,
        parkour: false,
      });
      expect(followed.target.username).toBe("Follower");
      expect(followed.navigation.status).toBe("following");
      expect(followed.navigation.goal).toMatchObject({
        kind: "follow",
        username: "Follower",
        range: 2,
      });
      await delay(600);
      const stoppedFollow = await callTool<{ stopped: boolean; navigation: { status: string } }>(
        client,
        "bot_stop",
        { id: botId },
      );
      expect(stoppedFollow.stopped).toBe(true);
      expect(stoppedFollow.navigation.status).toBe("stopped");

      const badFollow = await client.callTool({
        name: "bot_follow",
        arguments: { id: botId, username: "NoSuchPlayer" },
      });
      expect(badFollow.isError).toBe(true);
      expect(errorCode(badFollow)).toBe("player_not_found");

      const restarted = await callTool<{ navigation: { status: string } }>(client, "bot_walk_to", {
        id: botId,
        x: initial.bot.position.x,
        y: targetY,
        z: initial.bot.position.z,
        range: 1,
        wait: false,
        timeout_ms: 5000,
      });
      expect(restarted.navigation.status).toBe("walking");
      await callTool(client, "bot_control", {
        id: botId,
        control: "sneak",
        state: true,
        duration_ms: 150,
      });
      const afterManualControl = await callTool<{
        navigation: { status: string };
        controls: string[];
      }>(client, "get_bot_state", { id: botId });
      expect(afterManualControl.navigation.status).toBe("stopped");

      const disconnected = await callTool<{ disconnected: boolean }>(client, "disconnect_bot", {
        id: botId,
      });
      expect(disconnected).toMatchObject({ disconnected: true });
    } finally {
      await client.close();
      await service.dispose();
      mock.close();
    }
  }, 30_000);
});
