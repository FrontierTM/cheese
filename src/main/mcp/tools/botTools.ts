import type { McpServer, ToolAnnotations } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AppService } from "@/main/app/AppService";
import {
  BOT_CONTROL_NAMES,
  BOT_PANORAMA_DEFAULT_FACE_HEIGHT,
  BOT_PANORAMA_DEFAULT_FACE_WIDTH,
  BOT_SCREENSHOT_DEFAULT_HEIGHT,
  BOT_SCREENSHOT_DEFAULT_WIDTH,
  BOT_SCREENSHOT_MAX_HEIGHT,
  BOT_SCREENSHOT_MAX_WIDTH,
  BOT_SCREENSHOT_MIN_HEIGHT,
  BOT_SCREENSHOT_MIN_WIDTH,
} from "@/main/bots/constants";
import { BotError } from "@/main/bots/errors";
import type {
  BotLookInput,
  HudRenderOptions,
  PanoramaInput,
  PanoramaResult,
  ScreenshotInput,
  ScreenshotResult,
} from "@/main/bots/types";
import {
  beginTrackedCall,
  CheeseToolError,
  IDEMPOTENT_WRITE_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  registerJsonTool,
  toolFailure,
  WRITE_ANNOTATIONS,
} from "./toolUtils";

const botIdField = z
  .string()
  .min(1)
  .optional()
  .describe("Bot id from list_bots (for example bot-1). Omit to use the current window bot.");

const hudOptionsSchema = z
  .object({
    showChat: z.boolean().optional().describe("Draw chat history (default true)."),
    showScoreboard: z.boolean().optional().describe("Draw the sidebar scoreboard (default true)."),
    showBossBars: z.boolean().optional().describe("Draw boss bars (default true)."),
    showActionBar: z.boolean().optional().describe("Draw the action bar message (default true)."),
    showHotbar: z
      .boolean()
      .optional()
      .describe("Draw the hotbar, hearts, armor, hunger, air, and experience (default true)."),
    showMenu: z
      .boolean()
      .optional()
      .describe("Draw an open container/inventory menu (default true)."),
    showTitle: z.boolean().optional().describe("Draw title and subtitle text (default true)."),
    showCrosshair: z.boolean().optional().describe("Draw the crosshair (default true)."),
    showEffects: z.boolean().optional().describe("Draw active potion effects (default true)."),
    showTabList: z
      .boolean()
      .optional()
      .describe("Draw the tab list overlay with header, footer, and ping (default false)."),
    showDebug: z
      .boolean()
      .optional()
      .describe("Draw a debug panel with bot id, coordinates, and rotation (default false)."),
    debugLines: z
      .array(z.string().max(120))
      .max(12)
      .optional()
      .describe("Custom debug lines; only used when showDebug is true."),
  })
  .optional()
  .describe("HUD surface toggles. Omit to draw every active in-game HUD surface.");

function appErrorFor(error: BotError) {
  return {
    code: error.code,
    title: error.title,
    message: error.message,
    ...(error.hint ? { hint: error.hint } : {}),
    ...(error.context ? { context: JSON.stringify(error.context) } : {}),
  };
}

function toCheeseError(error: unknown): unknown {
  if (error instanceof BotError) return new CheeseToolError(appErrorFor(error));
  return error;
}

function imageToolFailure(title: string, error: unknown) {
  if (error instanceof BotError) return toolFailure(appErrorFor(error));
  return toolFailure({
    code: "tool_error",
    title: `${title} failed`,
    message: error instanceof Error ? error.message : String(error),
  });
}

function registerBotImageTool<Shape extends z.ZodRawShape>(
  server: McpServer,
  name: string,
  config: {
    title: string;
    description: string;
    inputSchema: z.ZodObject<Shape>;
    annotations: ToolAnnotations;
  },
  handler: (args: z.infer<z.ZodObject<Shape>>) => Promise<ScreenshotResult | PanoramaResult>,
): void {
  server.registerTool(
    name,
    {
      title: config.title,
      description: config.description,
      inputSchema: config.inputSchema,
      annotations: config.annotations,
    },
    async (args) => {
      const call = beginTrackedCall(server, "tool", name);
      try {
        const result = await handler(args as z.infer<z.ZodObject<Shape>>);
        const { image, ...metadata } = result;
        call?.finish("ok");
        return {
          content: [
            {
              type: "image" as const,
              data: Buffer.from(image).toString("base64"),
              mimeType: result.mimeType,
            },
            {
              type: "text" as const,
              text: `${JSON.stringify(metadata, null, 2)}\n`,
            },
          ],
        };
      } catch (error) {
        call?.finish("error", error instanceof Error ? error.message : String(error));
        return imageToolFailure(config.title, error);
      }
    },
  );
}

function compactHudOptions(input: z.infer<typeof hudOptionsSchema>): HudRenderOptions | undefined {
  if (!input) return undefined;
  return {
    ...(input.showChat !== undefined ? { showChat: input.showChat } : {}),
    ...(input.showScoreboard !== undefined ? { showScoreboard: input.showScoreboard } : {}),
    ...(input.showBossBars !== undefined ? { showBossBars: input.showBossBars } : {}),
    ...(input.showActionBar !== undefined ? { showActionBar: input.showActionBar } : {}),
    ...(input.showHotbar !== undefined ? { showHotbar: input.showHotbar } : {}),
    ...(input.showMenu !== undefined ? { showMenu: input.showMenu } : {}),
    ...(input.showTitle !== undefined ? { showTitle: input.showTitle } : {}),
    ...(input.showCrosshair !== undefined ? { showCrosshair: input.showCrosshair } : {}),
    ...(input.showEffects !== undefined ? { showEffects: input.showEffects } : {}),
    ...(input.showTabList !== undefined ? { showTabList: input.showTabList } : {}),
    ...(input.showDebug !== undefined ? { showDebug: input.showDebug } : {}),
    ...(input.debugLines !== undefined ? { debugLines: input.debugLines } : {}),
  };
}

function degreesToRadians(value: number | undefined): number | undefined {
  return value === undefined ? undefined : (value * Math.PI) / 180;
}

const renderFormatSchema = z
  .enum(["png", "jpeg"])
  .default("png")
  .describe("Image encoding returned in the MCP image content block (default png).");

const nametagModeSchema = z
  .enum(["vanilla", "all", "off"])
  .default("vanilla")
  .describe(
    "Entity nametag mode: vanilla (players + custom-name-visible entities), all (label every entity with its custom/display/type name), or off.",
  );

const saveFields = {
  save: z
    .boolean()
    .default(false)
    .describe("Also write the image to disk and return its path (default false)."),
  directory: z
    .string()
    .optional()
    .describe("Absolute folder for saved images; defaults to Downloads/Cheese."),
};

const movementOptionFields = {
  sprint: z
    .boolean()
    .default(true)
    .describe("Allow sprinting on clear straight stretches (default true)."),
  parkour: z.boolean().default(true).describe("Allow parkour jumps across gaps (default true)."),
  allow_dig: z
    .boolean()
    .default(false)
    .describe(
      "Allow the pathfinder to break blocks in the way. This modifies the server world, so it is off by default.",
    ),
};

export function registerBotTools(server: McpServer, backend: AppService): void {
  registerJsonTool(
    server,
    "launch_bot",
    {
      title: "Launch a Mineflayer bot",
      description:
        "Launch an exclusive Mineflayer bot in the Cheese main process and connect it to a Minecraft Java server. Only one bot is allowed per Cheese window; disconnect the current bot before launching another. The bot's packet-derived world and HUD are available to get_bot_state, get_bot_hud, bot_screenshot, and bot_panorama. Supports offline usernames or saved Cheese accounts (offline accounts and cached Microsoft sign-ins). By default waits for spawn; if the server is slow it returns timedOut with the bot still connecting.",
      inputSchema: z.object({
        host: z.string().min(1).describe("Minecraft server hostname or IP address."),
        port: z.number().int().min(1).max(65535).default(25565).describe("Minecraft server port."),
        username: z
          .string()
          .optional()
          .describe(
            "Offline username (3–30 letters, numbers, or underscores) or Microsoft email. Omit to use a saved account.",
          ),
        accountId: z
          .string()
          .optional()
          .describe(
            "Saved Cheese account id from list_accounts. Offline accounts join offline; Microsoft accounts reuse their cached sign-in.",
          ),
        auth: z
          .enum(["offline", "microsoft"])
          .optional()
          .describe("Authentication mode when not derived from accountId (default offline)."),
        version: z
          .string()
          .optional()
          .describe(
            "Minecraft Java version supported by Mineflayer. Defaults to the configured proxy version when supported, otherwise 1.21.4. Call get_catalog or get_bot_render_info for versions.",
          ),
        label: z.string().max(64).optional().describe("Optional human-friendly label."),
        view_distance: z
          .number()
          .int()
          .min(2)
          .max(8)
          .optional()
          .describe("Default render view distance in chunks for this bot (default 4)."),
        wait_for_spawn: z
          .boolean()
          .default(true)
          .describe("Wait until the bot spawns or fails before returning (default true)."),
        spawn_timeout_ms: z
          .number()
          .int()
          .min(1000)
          .max(60000)
          .default(15000)
          .describe("Maximum wait for spawn when wait_for_spawn is true (1000–60000 ms)."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        const service = backend.getBotService();
        const result = await service.launchBot(
          {
            host: args.host,
            port: args.port,
            ...(args.username !== undefined ? { username: args.username } : {}),
            ...(args.accountId !== undefined ? { accountId: args.accountId } : {}),
            ...(args.auth !== undefined ? { auth: args.auth } : {}),
            ...(args.version !== undefined ? { version: args.version } : {}),
            ...(args.label !== undefined ? { label: args.label } : {}),
            ...(args.view_distance !== undefined ? { viewDistance: args.view_distance } : {}),
          },
          { waitForSpawn: args.wait_for_spawn, spawnTimeoutMs: args.spawn_timeout_ms },
        );
        return {
          bot: result.info,
          timedOut: result.timedOut,
          warning: result.warning,
          next:
            result.info.state === "ready"
              ? "Call get_bot_state, get_bot_hud, or bot_screenshot with this bot id."
              : "Call get_bot_state to check connection progress.",
        };
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "list_bots",
    {
      title: "List the Mineflayer bot",
      description:
        "List the bot launched in this Cheese window with its lifecycle state, endpoint, version, position, vitals, ping, last error, auth prompt, and render warnings.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => backend.getBotService().listBots(),
  );

  registerJsonTool(
    server,
    "get_bot_state",
    {
      title: "Get bot state and HUD snapshot",
      description:
        "Return the bot's connection info, position, navigation status, nearby entities, held movement controls, packet-derived HUD data (boss bars, scoreboard, chat, action bar, title/subtitle, tab list, hotbar, inventory window/menu, effects), and renderer asset status. Everything is read from the live packet stream; no Minecraft client screenshot is involved.",
      inputSchema: z.object({ id: botIdField }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ id }) => {
      try {
        return backend.getBotService().getSnapshot(id);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_bot_hud",
    {
      title: "Get bot HUD state",
      description:
        "Return the structured HUD payload for a bot: health, absorption, armor, hunger, air, experience, hotbar and offhand items, held item, boss bars, scoreboards, chat history, action bar, title/subtitle, tab list, open container/inventory menu, potion effects, and world time. Use bot_screenshot to render the same state as an image.",
      inputSchema: z.object({ id: botIdField }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ id }) => {
      try {
        return backend.getBotService().getHud(id);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_bot_render_info",
    {
      title: "Get bot renderer information",
      description:
        "Describe how bots are rendered to images: software rasterizer engine, HUD feature coverage, optional entity asset pack status/path, supported Mineflayer versions, and default versions. Includes why no native canvas or Minecraft screenshot is needed.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => backend.getBotService().getRenderInfo(),
  );

  registerJsonTool(
    server,
    "install_bot_render_assets",
    {
      title: "Install bot entity render assets",
      description:
        "Download the optional Mojang bedrock-samples pack (tag v1.21.50.7, sparse checkout of a few MB) into Cheese's data folder so players and mobs render with models and textures. Terrain, items, and HUD render without it. Requires git and network access to github.com; never bundles Mojang assets.",
      inputSchema: z.object({}),
      annotations: WRITE_ANNOTATIONS,
    },
    async () => {
      try {
        return await backend.getBotService().installRenderAssets();
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "disconnect_bot",
    {
      title: "Disconnect the bot",
      description:
        "Disconnect the current window's Mineflayer bot, release its renderer cache, and clear it so another bot can be launched.",
      inputSchema: z.object({
        id: botIdField,
        reason: z.string().max(200).optional().describe("Optional quit reason sent to the server."),
      }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    ({ id, reason }) => {
      try {
        const result = backend.getBotService().disconnectBot(id, reason);
        return { disconnected: true, ...result };
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "bot_chat",
    {
      title: "Send bot chat or command",
      description:
        "Send a public chat message or command (start with /) as the bot, or whisper a player by username. The message is sent to the live server; the bot must be spawned and ready.",
      inputSchema: z.object({
        id: botIdField,
        message: z
          .string()
          .min(1)
          .max(256)
          .describe("Chat message or /command (max 256 characters)."),
        whisper_to: z
          .string()
          .min(1)
          .max(32)
          .optional()
          .describe("Optional player name to whisper."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    ({ id, message, whisper_to }) => {
      try {
        return backend.getBotService().chat(id, message, whisper_to);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "bot_look",
    {
      title: "Aim the bot camera",
      description:
        "Set the bot's absolute yaw and/or pitch in degrees, or aim at a world point with lookAt. Mineflayer sends the rotation to the server and the rendered screenshot follows it.",
      inputSchema: z.object({
        id: botIdField,
        yaw_degrees: z.number().min(-360).max(360).optional().describe("Absolute yaw in degrees."),
        pitch_degrees: z
          .number()
          .min(-90)
          .max(90)
          .optional()
          .describe("Absolute pitch in degrees (positive looks up)."),
        look_at: z
          .object({
            x: z.number(),
            y: z.number(),
            z: z.number(),
          })
          .optional()
          .describe("World coordinates to look at; overrides yaw/pitch."),
        force: z.boolean().default(false).describe("Snap immediately instead of smoothing."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ id, yaw_degrees, pitch_degrees, look_at, force }) => {
      if (look_at === undefined && yaw_degrees === undefined && pitch_degrees === undefined) {
        throw new CheeseToolError({
          code: "invalid_look_target",
          title: "No look target",
          message: "Pass look_at, yaw_degrees, or pitch_degrees.",
        });
      }
      try {
        const input: BotLookInput = {
          ...(yaw_degrees !== undefined ? { yawDegrees: yaw_degrees } : {}),
          ...(pitch_degrees !== undefined ? { pitchDegrees: pitch_degrees } : {}),
          ...(look_at !== undefined ? { lookAt: look_at } : {}),
          force,
        };
        return await backend.getBotService().look(id, input);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "bot_control",
    {
      title: "Hold or release bot movement controls",
      description:
        "Set a Mineflayer movement control (forward, back, left, right, jump, sneak, sprint) on or off. Optionally hold it for a duration and release automatically. Manual controls stop any active pathfinding walk/follow first. Use bot_walk_to for obstacle-aware navigation instead of holding forward. Controls are cleared when the bot disconnects.",
      inputSchema: z.object({
        id: botIdField,
        control: z.enum(BOT_CONTROL_NAMES),
        state: z.boolean().describe("True to hold the control, false to release it."),
        duration_ms: z
          .number()
          .int()
          .min(50)
          .max(30000)
          .optional()
          .describe("When state is true, release automatically after this many milliseconds."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    ({ id, control, state, duration_ms }) => {
      try {
        return backend.getBotService().setControl(id, control, state, duration_ms);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "bot_walk_to",
    {
      title: "Walk the bot to coordinates",
      description:
        "Use A* pathfinding to walk the bot to x, y, z, routing around obstacles, climbing steps, jumping gaps, and optionally sprinting. Stops any active walk or follow first. By default waits for arrival; if timeout_ms elapses the bot stops and returns timedOut with its current position. Digging and towers are disabled unless allow_dig is true.",
      inputSchema: z.object({
        id: botIdField,
        x: z.number().min(-30_000_000).max(30_000_000).describe("Target X coordinate."),
        y: z.number().min(-4096).max(4096).describe("Target Y coordinate."),
        z: z.number().min(-30_000_000).max(30_000_000).describe("Target Z coordinate."),
        range: z
          .number()
          .min(0)
          .max(32)
          .default(1)
          .describe("How close to the target counts as arrived, in blocks (default 1)."),
        ...movementOptionFields,
        wait: z
          .boolean()
          .default(true)
          .describe(
            "Wait for arrival (default true). Set false to return immediately while walking.",
          ),
        timeout_ms: z
          .number()
          .int()
          .min(1000)
          .max(120000)
          .default(30000)
          .describe("Maximum wait in milliseconds when wait is true (default 30000)."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getBotService().walkTo(args.id, {
          x: args.x,
          y: args.y,
          z: args.z,
          range: args.range,
          sprint: args.sprint,
          parkour: args.parkour,
          allowDig: args.allow_dig,
          wait: args.wait,
          timeoutMs: args.timeout_ms,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "bot_follow",
    {
      title: "Follow a player or entity",
      description:
        "Use dynamic A* pathfinding to follow a visible player (by username) or entity (by entity_id from get_bot_state). Recalculates the route as the target moves. Use bot_stop to stop following.",
      inputSchema: z.object({
        id: botIdField,
        username: z
          .string()
          .min(1)
          .max(32)
          .optional()
          .describe("Player username to follow (must be tracked and visible)."),
        entity_id: z
          .number()
          .int()
          .optional()
          .describe("Entity id from get_bot_state near the bot to follow instead of a player."),
        range: z
          .number()
          .min(0)
          .max(16)
          .default(2)
          .describe("Follow distance in blocks (default 2)."),
        ...movementOptionFields,
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      try {
        return backend.getBotService().follow(args.id, {
          ...(args.username !== undefined ? { username: args.username } : {}),
          ...(args.entity_id !== undefined ? { entityId: args.entity_id } : {}),
          range: args.range,
          sprint: args.sprint,
          parkour: args.parkour,
          allowDig: args.allow_dig,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "bot_stop",
    {
      title: "Stop bot movement",
      description:
        "Stop active pathfinding (walk or follow) immediately and release held movement controls. Returns the bot's navigation status and position.",
      inputSchema: z.object({ id: botIdField }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    ({ id }) => {
      try {
        return backend.getBotService().stopNavigation(id);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "bot_click_slot",
    {
      title: "Click a bot menu or inventory slot",
      description:
        "Click a slot in the bot's open container/inventory window (or its player inventory). Use get_bot_state or get_bot_hud to inspect menus and slot indexes first. Mode 0 = normal click, 1 = shift click, 2 = number-key/swap; mouseButton 0 = left, 1 = right.",
      inputSchema: z.object({
        id: botIdField,
        slot: z
          .number()
          .int()
          .min(-999)
          .max(200)
          .describe("Window slot index (use -999 to click outside/drop held cursor item)."),
        mouse_button: z.number().int().min(0).max(2).default(0).describe("0 left, 1 right."),
        mode: z
          .number()
          .int()
          .min(0)
          .max(6)
          .default(0)
          .describe(
            "0 normal, 1 shift, 2 number key/swap, 3 middle, 4 drop, 5 drag, 6 double click.",
          ),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ id, slot, mouse_button, mode }) => {
      try {
        return await backend.getBotService().clickSlot(id, slot, mouse_button, mode);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "bot_close_window",
    {
      title: "Close the bot's open window",
      description: "Close the bot's currently open container/inventory menu, if any.",
      inputSchema: z.object({ id: botIdField }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    ({ id }) => {
      try {
        return backend.getBotService().closeWindow(id);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerBotImageTool(
    server,
    "bot_screenshot",
    {
      title: "Render the bot's current game view",
      description:
        "Render the bot's current first-person view from its packet-derived prismarine world and overlay the full in-game HUD: scoreboard, boss bars, chat, action bar, title/subtitle, hotbar with item sprites, hearts/armor/hunger/air/XP, tab list, potion effects, and any open container/inventory menu. Renders every entity type: Bedrock mobs/players (or proxy bodies without the optional asset pack), entity nametags, block/item/text display entities, falling blocks, primed TNT, dropped items, projectiles, physics-driven poses, boats, minecarts, item frames, paintings, and more. Returns PNG or JPEG directly as MCP image content plus JSON metadata; optionally saves it to disk. No screenshot is taken from a Minecraft client.",
      inputSchema: z.object({
        id: botIdField,
        width: z
          .number()
          .int()
          .min(BOT_SCREENSHOT_MIN_WIDTH)
          .max(BOT_SCREENSHOT_MAX_WIDTH)
          .default(BOT_SCREENSHOT_DEFAULT_WIDTH)
          .describe("Image width in pixels (160–1920, default 640)."),
        height: z
          .number()
          .int()
          .min(BOT_SCREENSHOT_MIN_HEIGHT)
          .max(BOT_SCREENSHOT_MAX_HEIGHT)
          .default(BOT_SCREENSHOT_DEFAULT_HEIGHT)
          .describe("Image height in pixels (90–1080, default 360)."),
        view_distance: z
          .number()
          .int()
          .min(2)
          .max(8)
          .optional()
          .describe("Chunk render distance (2–8, default the bot's launch view distance)."),
        yaw_degrees: z
          .number()
          .optional()
          .describe("Camera yaw override in degrees for this frame only."),
        pitch_degrees: z
          .number()
          .min(-90)
          .max(90)
          .optional()
          .describe("Camera pitch override in degrees for this frame only."),
        fov: z
          .number()
          .min(30)
          .max(110)
          .optional()
          .describe("Vertical field of view in degrees (default 70)."),
        include_hud: z
          .boolean()
          .default(true)
          .describe("Overlay the in-game HUD on the rendered world (default true)."),
        hud: hudOptionsSchema,
        nametags: nametagModeSchema,
        format: renderFormatSchema,
        quality: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("JPEG quality 1–100 (default 90; ignored for PNG)."),
        ...saveFields,
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      const hud = compactHudOptions(args.hud);
      const input: Omit<ScreenshotInput, "botId"> = {
        width: args.width,
        height: args.height,
        ...(args.view_distance !== undefined ? { viewDistance: args.view_distance } : {}),
        ...(args.yaw_degrees !== undefined
          ? { yawRadians: degreesToRadians(args.yaw_degrees) }
          : {}),
        ...(args.pitch_degrees !== undefined
          ? { pitchRadians: degreesToRadians(args.pitch_degrees) }
          : {}),
        ...(args.fov !== undefined ? { fov: args.fov } : {}),
        includeHud: args.include_hud,
        ...(hud ? { hud } : {}),
        nametags: args.nametags,
        format: args.format,
        ...(args.quality !== undefined ? { quality: args.quality } : {}),
        save: args.save,
        ...(args.directory !== undefined ? { directory: args.directory } : {}),
      };
      return backend.getBotService().captureScreenshot(args.id, input);
    },
  );

  registerBotImageTool(
    server,
    "bot_panorama",
    {
      title: "Render a horizontal bot panorama",
      description:
        "Render a multi-face horizontal panorama (default 4 faces across 360° starting north) from the bot's packet-derived world using the same software rasterizer, returned as one wide PNG/JPEG MCP image block. Includes all entity types, display/falling-block entities, physics poses, and nametags on each face. Replaces native-canvas panorama plugins. HUD overlay is optional (default off); save to disk optionally.",
      inputSchema: z.object({
        id: botIdField,
        width: z
          .number()
          .int()
          .min(BOT_SCREENSHOT_MIN_WIDTH)
          .max(BOT_SCREENSHOT_MAX_WIDTH)
          .default(BOT_PANORAMA_DEFAULT_FACE_WIDTH)
          .describe("Width of each face in pixels (default 480)."),
        height: z
          .number()
          .int()
          .min(BOT_SCREENSHOT_MIN_HEIGHT)
          .max(BOT_SCREENSHOT_MAX_HEIGHT)
          .default(BOT_PANORAMA_DEFAULT_FACE_HEIGHT)
          .describe("Height of each face in pixels (default 270)."),
        faces: z
          .number()
          .int()
          .min(2)
          .max(8)
          .default(4)
          .describe("Number of horizontal faces around the horizon (2–8, default 4)."),
        view_distance: z
          .number()
          .int()
          .min(2)
          .max(8)
          .optional()
          .describe("Chunk render distance (2–8, default the bot's launch view distance)."),
        start_yaw_degrees: z
          .number()
          .optional()
          .describe("Yaw of the first face in degrees (default 0, north)."),
        pitch_degrees: z
          .number()
          .min(-90)
          .max(90)
          .optional()
          .describe("Camera pitch in degrees for all faces."),
        fov: z
          .number()
          .min(30)
          .max(110)
          .optional()
          .describe("Vertical field of view in degrees (default 70)."),
        include_hud: z
          .boolean()
          .default(false)
          .describe("Overlay the HUD on every face (default false)."),
        hud: hudOptionsSchema,
        nametags: nametagModeSchema,
        format: renderFormatSchema,
        quality: z.number().int().min(1).max(100).optional(),
        ...saveFields,
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      const hud = compactHudOptions(args.hud);
      const input: Omit<PanoramaInput, "botId"> = {
        width: args.width,
        height: args.height,
        faces: args.faces,
        ...(args.view_distance !== undefined ? { viewDistance: args.view_distance } : {}),
        ...(args.start_yaw_degrees !== undefined
          ? { startYawRadians: degreesToRadians(args.start_yaw_degrees) }
          : {}),
        ...(args.pitch_degrees !== undefined
          ? { pitchRadians: degreesToRadians(args.pitch_degrees) }
          : {}),
        ...(args.fov !== undefined ? { fov: args.fov } : {}),
        includeHud: args.include_hud,
        ...(hud ? { hud } : {}),
        nametags: args.nametags,
        format: args.format,
        ...(args.quality !== undefined ? { quality: args.quality } : {}),
        save: args.save,
        ...(args.directory !== undefined ? { directory: args.directory } : {}),
      };
      return backend.getBotService().capturePanorama(args.id, input);
    },
  );
}
