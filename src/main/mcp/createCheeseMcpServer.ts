import { McpServer } from "@modelcontextprotocol/server";
import { SCRIPT_EVENTS, SCRIPT_EXAMPLE, scriptApiReference } from "@shared/scripts";
import { z } from "zod";
import type { AppService } from "@/main/app/AppService";
import { computeCaptureStats } from "@/renderer/lib/stats/statsCompute";
import type { McpUsageTracker } from "./McpUsageTracker";
import { buildSearchSyntaxMarkdown } from "./searchSyntax";
import { registerBotTools } from "./tools/botTools";
import { registerExportTools } from "./tools/exportTools";
import { registerFilterTools } from "./tools/filterTools";
import { registerInterceptTools, summarizeInterceptSnapshot } from "./tools/interceptTools";
import { registerPacketTools } from "./tools/packetTools";
import { registerScriptTools } from "./tools/scriptTools";
import { attachMcpUsageTracker } from "./tools/toolUtils";
import { registerWorkspaceTools } from "./tools/workspaceTools";

export const MCP_SERVER_NAME = "cheese";
export const MCP_SERVER_VERSION = "0.3.0";

export const MCP_INSTRUCTIONS = [
  "Cheese is a local Minecraft: Java Edition packet workbench. This MCP server exposes the live capture, proxy, filters, codecs, event scripts, settings, and exports.",
  "Start with get_overview, then use get_search_syntax and search_packets (or list_packets) to find packets.",
  "Inspect packets with get_packet, get_packet_json, get_packet_hex, get_packet_field_map, get_packet_wiki, and get_packet_matches.",
  "Automate live traffic with event scripts: read get_script_api_reference, then list_scripts, get_script, save_script, set_script_enabled, get_script_logs, and delete_script. Scripts have Node.js access (require, process, fs, fetch) and can drop, rewrite, or send live packets.",
  "Intercept and edit live packets: read get_intercept_snapshot, manage pause rules with save_intercept_rule, delete_intercept_rule, and set_intercept_rule_enabled, and toggle interception with set_intercept_enabled. When a packet pauses, inspect it with get_intercept_packet and resolve it with resume_intercept_packet (optionally with edited dataJson) or drop_intercept_packet. Enabling interception can freeze a live session until paused packets are resolved.",
  "Launch one exclusive Mineflayer bot per Cheese window with launch_bot (host, port, username or saved accountId, optional version; disconnect it before launching another), inspect it with list_bots, get_bot_state, and get_bot_hud, navigate it with bot_walk_to (A* pathfinding to coordinates), bot_follow (follow a player or entity), and bot_stop, and drive it with bot_chat, bot_look, bot_control, bot_click_slot, bot_close_window, and disconnect_bot.",
  "Render the bot's packet-derived game view without a Minecraft client screenshot: bot_screenshot returns PNG/JPEG MCP image content with the world plus in-game HUD (scoreboard, boss bars, chat, action bar, title/subtitle, hotbar, hearts/armor/hunger/air/XP, tab list, menus, effects). bot_panorama renders a multi-face panorama. get_bot_render_info reports engine and asset status; install_bot_render_assets fetches optional player/mob models.",
  "Analyze traffic with get_stats. Export single packets with save_packet, packet data with export_packets, captures with export_capture, and a complete backup bundle with export_everything.",
  "Read tools are safe; write/destructive tools change live app state (settings, capture, filters, proxy, accounts, scripts) and should only be used when the user asks for that change.",
].join(" ");

function jsonResource(uri: URL, value: unknown) {
  return {
    contents: [
      {
        uri: uri.href,
        mimeType: "application/json",
        text: `${JSON.stringify(value, null, 2)}\n`,
      },
    ],
  };
}

export function createCheeseMcpServer(backend: AppService, tracker?: McpUsageTracker): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    {
      instructions: MCP_INSTRUCTIONS,
      capabilities: { tools: {}, resources: {}, prompts: {} },
    },
  );
  attachMcpUsageTracker(server, tracker);

  const tracked = <T>(
    kind: "resource" | "prompt",
    name: string,
    run: () => T | Promise<T>,
  ): Promise<T> => {
    const call = tracker?.beginCall(kind, name) ?? null;
    return Promise.resolve()
      .then(run)
      .then(
        (result) => {
          call?.finish("ok");
          return result;
        },
        (error) => {
          call?.finish("error", error instanceof Error ? error.message : String(error));
          throw error;
        },
      );
  };

  registerWorkspaceTools(server, backend);
  registerPacketTools(server, backend);
  registerFilterTools(server, backend);
  registerScriptTools(server, backend);
  registerInterceptTools(server, backend);
  registerBotTools(server, backend);
  registerExportTools(server, backend);

  server.registerResource(
    "overview",
    "cheese://overview",
    {
      title: "Cheese workspace overview",
      description: "Live proxy, capture, and configuration summary as JSON.",
      mimeType: "application/json",
    },
    async (uri) =>
      tracked("resource", "overview", () => {
        const bootstrap = backend.getBootstrap();
        const stats = computeCaptureStats(bootstrap.packets);
        return jsonResource(uri, {
          proxy: bootstrap.proxy,
          capture: {
            packets: stats.totalPackets,
            versions: stats.versions,
            bytes: stats.totalBytes,
            generation: bootstrap.captureGeneration,
          },
          settings: bootstrap.settings,
          intercept: summarizeInterceptSnapshot(backend.getInterceptSnapshot()),
          bots: backend.getBotsSnapshot(),
          preferences: {
            ...bootstrap.preferences,
            mcp: { ...bootstrap.preferences.mcp, authToken: "[redacted]" },
          },
          mcpServer: backend.getMcpStatus(),
          mcpUsage: backend.getMcpUsage(),
        });
      }),
  );

  server.registerResource(
    "filters",
    "cheese://filters",
    {
      title: "Cheese filter configuration",
      description:
        "Saved filters, profiles, hidden packet types, capture detail levels, and recent searches as JSON.",
      mimeType: "application/json",
    },
    async (uri) =>
      tracked("resource", "filters", () => jsonResource(uri, backend.getFilterFileSnapshot())),
  );

  server.registerResource(
    "codecs",
    "cheese://codecs",
    {
      title: "Cheese codec catalog",
      description: "Built-in and custom payload codecs as JSON.",
      mimeType: "application/json",
    },
    async (uri) =>
      tracked("resource", "codecs", () =>
        jsonResource(uri, { codecs: backend.getCodecsCatalog() }),
      ),
  );

  server.registerResource(
    "scripts",
    "cheese://scripts",
    {
      title: "Cheese scripts",
      description: "Saved event scripts, runtime statuses, and recent console lines as JSON.",
      mimeType: "application/json",
    },
    async (uri) =>
      tracked("resource", "scripts", () => jsonResource(uri, backend.getScriptsSnapshot())),
  );

  server.registerResource(
    "script-api",
    "cheese://script-api",
    {
      title: "Cheese scripting API reference",
      description: "Events, script API signatures, limits, notes, and example for Cheese scripts.",
      mimeType: "application/json",
    },
    async (uri) => tracked("resource", "script-api", () => jsonResource(uri, scriptApiReference())),
  );

  server.registerResource(
    "intercept",
    "cheese://intercept",
    {
      title: "Cheese intercept queue",
      description:
        "Intercept settings, pause rules, held queue metadata, and the paused packet's editable JSON as JSON.",
      mimeType: "application/json",
    },
    async (uri) =>
      tracked("resource", "intercept", () => {
        const snapshot = backend.getInterceptSnapshot();
        const paused = snapshot.pausedId ? backend.getInterceptPacket(snapshot.pausedId) : null;
        return jsonResource(uri, {
          ...snapshot,
          pausedPacket: paused?.ok ? paused.data.packet : null,
        });
      }),
  );

  server.registerResource(
    "bots",
    "cheese://bots",
    {
      title: "Cheese Mineflayer bot",
      description:
        "Live window bot, connection state, HUD/render warnings, renderer engine status, and optional asset pack availability as JSON.",
      mimeType: "application/json",
    },
    async (uri) =>
      tracked("resource", "bots", async () => {
        const renderInfo = await backend.getBotService().getRenderInfo();
        return jsonResource(uri, {
          ...backend.getBotsSnapshot(),
          render: {
            engine: renderInfo.engine.id,
            library: renderInfo.engine.library,
            assets: renderInfo.assets,
            supportedBotVersions: renderInfo.supportedBotVersions,
          },
        });
      }),
  );

  server.registerResource(
    "stats",
    "cheese://stats",
    {
      title: "Cheese capture statistics",
      description: "Live traffic statistics for the whole in-memory capture as JSON.",
      mimeType: "application/json",
    },
    async (uri) =>
      tracked("resource", "stats", () =>
        jsonResource(uri, computeCaptureStats(backend.getBootstrap().packets)),
      ),
  );

  server.registerResource(
    "search-syntax",
    "cheese://search-syntax",
    {
      title: "Cheese packet search syntax",
      description: "Markdown reference for the packet search query language.",
      mimeType: "text/markdown",
    },
    async (uri) =>
      tracked("resource", "search-syntax", () => ({
        contents: [
          {
            uri: uri.href,
            mimeType: "text/markdown",
            text: buildSearchSyntaxMarkdown(),
          },
        ],
      })),
  );

  server.registerPrompt(
    "analyze_capture",
    {
      title: "Analyze the current capture",
      description: "Guide an analysis of the captured traffic.",
      argsSchema: z.object({
        goal: z.string().optional().describe("What to look for, for example errors or chat."),
      }),
    },
    ({ goal }) =>
      tracked("prompt", "analyze_capture", () => {
        const bootstrap = backend.getBootstrap();
        const stats = computeCaptureStats(bootstrap.packets);
        const target = goal?.trim()
          ? `Goal: ${goal.trim()}.`
          : "Goal: summarize protocol activity and anomalies.";
        return {
          description: "Analyze a Cheese capture with search, stats, and packet inspection.",
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: [
                  `${target} Cover the current capture.`,
                  `Current capture: ${stats.totalPackets} packets (${stats.totalBytes} bytes).`,
                  "Workflow: call get_overview, get_search_syntax, get_stats, and search_packets; inspect interesting packets with get_packet / get_packet_json / get_packet_hex; call get_packet_wiki when protocol context helps; offer export_everything or export_packets for deliverables.",
                ].join("\n"),
              },
            },
          ],
        };
      }),
  );

  server.registerPrompt(
    "write_script",
    {
      title: "Write an event script",
      description:
        "Guide creation of a Cheese JavaScript script that reacts to proxy events, with validation and console checks.",
      argsSchema: z.object({
        goal: z
          .string()
          .describe("What the script should do, including which packets or session events."),
        name: z.string().optional().describe("Optional script name."),
      }),
    },
    ({ goal, name }) =>
      tracked("prompt", "write_script", () => ({
        description: "Create, save, and verify a Cheese event script.",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                `Write a Cheese script${name ? ` named "${name}"` : ""} that: ${goal}`,
                "Call get_script_api_reference first and follow its event names, limits, and synchronous handler rules.",
                "Scripts have full Node.js access (require, process, fs, fetch); keep packet decisions synchronous and handle async errors.",
                "Save it with save_script (enabled: false unless the user explicitly wants it running immediately), enable it with set_script_enabled only when appropriate, then inspect get_script_logs to verify behavior and report the script id, status, and any errors.",
                `Available events: ${SCRIPT_EVENTS.map((event) => event.name).join(", ")}.`,
                `Example:\n${SCRIPT_EXAMPLE}`,
              ].join("\n\n"),
            },
          },
        ],
      })),
  );

  server.registerPrompt(
    "monitor_bot",
    {
      title: "Monitor and render a bot",
      description:
        "Guide launching or checking a Mineflayer bot, inspecting its live HUD state, and returning a packet-rendered screenshot.",
      argsSchema: z.object({
        goal: z
          .string()
          .optional()
          .describe("What to observe or do with the bot, for example check chat."),
        botId: z
          .string()
          .optional()
          .describe("Optional bot id; omit to use the current window bot."),
      }),
    },
    ({ goal, botId }) =>
      tracked("prompt", "monitor_bot", () => {
        const target = goal?.trim()
          ? `Goal: ${goal.trim()}.`
          : "Goal: inspect the bot's current view and HUD.";
        const botArg = botId ? `{ id: "${botId}" }` : "{}";
        return {
          description: "Inspect a Mineflayer bot and render its packet-derived game view.",
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: [
                  target,
                  "Start with list_bots. If no bot is launched, call launch_bot with the server host, port, and a username or saved accountId, then wait for state ready.",
                  `Call get_bot_state with ${botArg} to read position, navigation status, vitals, nearby entities, scoreboards, boss bars, chat, action bar, title, tab list, hotbar, effects, and any open menu.`,
                  `Call bot_screenshot with ${botArg} (include_hud: true) to get the rendered PNG/JPEG image content; add showTabList for the tab list overlay and save: true to write it to disk. Use bot_panorama for a wide world view.`,
                  "Move the bot with bot_walk_to using coordinates from get_bot_state (A* pathfinding around obstacles; waits for arrival by default), use bot_follow to track a player or entity, and use bot_stop to cancel navigation.",
                  "Use get_bot_render_info if entities look missing; install_bot_render_assets fetches the optional bedrock-samples pack. Only act on the live server with bot_walk_to, bot_follow, bot_stop, bot_chat, bot_look, bot_control, bot_click_slot, or bot_close_window when the goal requires it.",
                ].join("\n"),
              },
            },
          ],
        };
      }),
  );

  server.registerPrompt(
    "find_and_export",
    {
      title: "Find packets and export them",
      description: "Search the capture for packets matching a query and export the results.",
      argsSchema: z.object({
        query: z.string().describe("Cheese search query to locate packets."),
      }),
    },
    ({ query }) =>
      tracked("prompt", "find_and_export", () => ({
        description: "Find matching packets and export them.",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                `Find captured packets matching: ${query}`,
                "Call search_packets with this query, summarize the matches, then export the matching packets with export_packets (choose jsonl for large sets) or export_everything if the user wants the complete workspace. Report the written file paths and counts.",
              ].join("\n"),
            },
          },
        ],
      })),
  );

  return server;
}
