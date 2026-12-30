import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AppService } from "@/main/app/AppService";
import { toCheeseError } from "./imageToolSupport";
import { IDEMPOTENT_WRITE_ANNOTATIONS, registerJsonTool, WRITE_ANNOTATIONS } from "./toolUtils";

export function registerBotLifecycleTools(server: McpServer, backend: AppService): void {
  registerJsonTool(
    server,
    "launch_bot",
    {
      title: "Launch a Mineflayer bot",
      description:
        "Launch an exclusive Mineflayer bot in the Cheese main process and connect it to a Minecraft Java server. Only one bot or Minecraft session is allowed per Cheese window; a proxied session (or a listening proxy) blocks bot launch with session_active, and disconnect the current bot before launching another. The launched bot is inspected, debugged, driven, and rendered with the shared session tools (state/inspection tools, wait/packet tools, world action tools, screenshot, and panorama). Supports offline usernames or saved Cheese accounts (offline accounts and cached Microsoft sign-ins). By default waits for spawn; if the server is slow it returns timedOut with the bot still connecting.",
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
}
