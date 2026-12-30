import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AppService } from "@/main/app/AppService";
import { BOT_CONTROL_NAMES } from "@/main/bots/constants";
import type { BotLookInput } from "@/main/bots/types";
import { toCheeseError } from "./imageToolSupport";
import {
  CheeseToolError,
  IDEMPOTENT_WRITE_ANNOTATIONS,
  registerJsonTool,
  WRITE_ANNOTATIONS,
} from "./toolUtils";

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
        "Launch an exclusive Mineflayer bot in the Cheese main process and connect it to a Minecraft Java server. Only one bot or Minecraft session is allowed per Cheese window; a proxied session (or a listening proxy) blocks bot launch with session_active, and disconnect the current bot before launching another. The launched bot is driven and rendered with the shared session tools (get_state, get_hud, screenshot, panorama, bot_chat, bot_look, bot_control, bot_walk_to, bot_follow, bot_stop, bot_click_slot, bot_close_window). Supports offline usernames or saved Cheese accounts (offline accounts and cached Microsoft sign-ins). By default waits for spawn; if the server is slow it returns timedOut with the bot still connecting.",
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
            "Minecraft Java version supported by Mineflayer. Defaults to the configured proxy version when supported, otherwise 1.21.4. Call get_catalog or get_render_info for versions.",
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
              ? "Call get_state, get_hud, or screenshot."
              : "Call get_state to check connection progress.",
        };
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
        reason: z.string().max(200).optional().describe("Optional quit reason sent to the server."),
      }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    ({ reason }) => {
      try {
        const result = backend.getBotService().disconnectBot(reason);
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
      title: "Send chat or a command as the active session",
      description:
        "Send a public chat message or command (start with /) as the active Mineflayer bot or the player in the proxied Minecraft session, or whisper a player by username. The message is sent to the live server; the bot or proxied session must be spawned and ready.",
      inputSchema: z.object({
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
    async ({ message, whisper_to }) => {
      try {
        return await backend.getActiveSessionService().chat(message, whisper_to);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "bot_look",
    {
      title: "Aim the active session camera",
      description:
        "Set the active bot or proxied Minecraft session player's absolute yaw and/or pitch in degrees, or aim at a world point with lookAt. Cheese sends the rotation to the server and mirrors it back to the real Minecraft client when a proxied session is active; the rendered screenshot follows it.",
      inputSchema: z.object({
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
    async ({ yaw_degrees, pitch_degrees, look_at, force }) => {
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
        return await backend.getActiveSessionService().look(input);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "bot_control",
    {
      title: "Hold or release movement controls",
      description:
        "Set a movement control (forward, back, left, right, jump, sneak, sprint) on or off for the active Mineflayer bot or proxied Minecraft session player. Optionally hold it for a duration and release automatically. Manual controls stop any active pathfinding walk/follow first. For a proxied session, Cheese drives the player through the proxy and keeps the real client position synchronized. Controls are cleared when the session ends.",
      inputSchema: z.object({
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
    async ({ control, state, duration_ms }) => {
      try {
        return await backend.getActiveSessionService().setControl(control, state, duration_ms);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "bot_walk_to",
    {
      title: "Walk to coordinates",
      description:
        "Use A* pathfinding to walk the active Mineflayer bot or proxied Minecraft session player to x, y, z, routing around obstacles, climbing steps, jumping gaps, and optionally sprinting. Stops any active walk or follow first. By default waits for arrival; if timeout_ms elapses the player stops and returns timedOut with its current position. Digging and towers are disabled unless allow_dig is true. For a proxied session, Cheese sends movement to the server, updates the real client position, and drops conflicting client movement packets.",
      inputSchema: z.object({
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
        return await backend.getActiveSessionService().walkTo({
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
        "Use dynamic A* pathfinding to follow a visible player (by username) or entity (by entity_id from get_state) as the active bot or proxied Minecraft session player. Recalculates the route as the target moves. Use bot_stop to stop following.",
      inputSchema: z.object({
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
          .describe(
            "Entity id from get_state near the active player to follow instead of a player.",
          ),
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
    async (args) => {
      try {
        return await backend.getActiveSessionService().follow({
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
      title: "Stop movement",
      description:
        "Stop active pathfinding (walk or follow) immediately and release held movement controls for the active bot or proxied Minecraft session player. Returns navigation status and position.",
      inputSchema: z.object({}),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    async () => {
      try {
        return await backend.getActiveSessionService().stopNavigation();
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "bot_click_slot",
    {
      title: "Click a menu or inventory slot",
      description:
        "Click a slot in the active bot or proxied Minecraft session player's open container/inventory window (or its player inventory). Use get_state or get_hud to inspect menus and slot indexes first. Mode 0 = normal click, 1 = shift click, 2 = number-key/swap; mouseButton 0 = left, 1 = right.",
      inputSchema: z.object({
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
    async ({ slot, mouse_button, mode }) => {
      try {
        return await backend.getActiveSessionService().clickSlot(slot, mouse_button, mode);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "bot_close_window",
    {
      title: "Close the open window",
      description:
        "Close the active bot or proxied Minecraft session player's currently open container/inventory menu, if any.",
      inputSchema: z.object({}),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    async () => {
      try {
        return await backend.getActiveSessionService().closeWindow();
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );
}
