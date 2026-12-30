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
  createFakeMineflayerBot,
  emitSampleHudEvents,
  type FakeBotFixture,
} from "../support/botFixtures";
import { getFreePort, makeTempDir } from "../support/helpers";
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
        "bot_chat",
        "bot_look",
        "bot_control",
        "bot_walk_to",
        "bot_follow",
        "bot_stop",
        "bot_click_slot",
        "bot_close_window",
      ];
      const sharedStateTools = [
        "get_state",
        "get_hud",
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
      ]) {
        expect(names).not.toContain(removed);
      }
      const stateTool = tools.tools.find((tool) => tool.name === "get_state");
      expect(stateTool?.annotations?.readOnlyHint).toBe(true);
      const chatTool = tools.tools.find((tool) => tool.name === "bot_chat");
      expect(chatTool?.annotations?.readOnlyHint).toBe(false);
      const walkTool = tools.tools.find((tool) => tool.name === "bot_walk_to");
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

      const chat = await callTool<{ message: string; whisperTo: string | null }>(
        client,
        "bot_chat",
        { message: "Hello from Cheese" },
      );
      expect(chat).toMatchObject({ message: "Hello from Cheese", whisperTo: null });
      expect(fixture.sent).toContain("Hello from Cheese");
      await callTool(client, "bot_chat", { message: "secret", whisper_to: "Alice" });
      expect(fixture.sent).toContain("/tell Alice secret");

      const looked = await callTool<{ rotation: { yawDegrees: number; pitchDegrees: number } }>(
        client,
        "bot_look",
        { look_at: { x: 8.5, y: 65.62, z: 0 } },
      );
      expect(Math.abs(looked.rotation.yawDegrees)).toBeLessThan(0.01);
      expect(Math.abs(looked.rotation.pitchDegrees)).toBeLessThan(0.01);

      const controlled = await callTool<{ controls: string[] }>(client, "bot_control", {
        control: "forward",
        state: true,
      });
      expect(controlled.controls).toEqual(["forward"]);
      expect(fixture.controlStates.forward).toBe(true);
      const released = await callTool<{ controls: string[] }>(client, "bot_control", {
        control: "forward",
        state: false,
      });
      expect(released.controls).toEqual([]);
      expect(fixture.controlStates.forward).toBe(false);

      const unavailableNavigation = await client.callTool({
        name: "bot_walk_to",
        arguments: { x: 6, y: 64, z: 8 },
      });
      expect(unavailableNavigation.isError).toBe(true);
      expect(errorCode(unavailableNavigation)).toBe("bot_navigation_unavailable");

      const clicked = await callTool<{ clicked: boolean; menu: { slots: unknown[] } }>(
        client,
        "bot_click_slot",
        { slot: 0, mouse_button: 0, mode: 0 },
      );
      expect(clicked.clicked).toBe(true);
      expect(clicked.menu.slots).toHaveLength(63);
      expect(fixture.clickedSlots).toEqual([{ slot: 0, mouseButton: 0, mode: 0 }]);
      const closed = await callTool<{ closed: boolean }>(client, "bot_close_window", {});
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
        name: "monitor_bot",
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
    } finally {
      await client.close();
      await service.dispose();
    }
  }, 30_000);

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
