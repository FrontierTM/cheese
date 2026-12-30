import { McpServer } from "@modelcontextprotocol/server";
import { SCRIPT_EVENTS, SCRIPT_EXAMPLE, scriptApiReference } from "@shared/scripts";
import { z } from "zod";
import type { AppService } from "@/main/app/AppService";
import { computeCaptureStats } from "@/renderer/lib/stats/statsCompute";
import type { McpUsageTracker } from "./McpUsageTracker";
import { buildSearchSyntaxMarkdown } from "./searchSyntax";
import { registerBotLifecycleTools } from "./tools/botLifecycleTools";
import { registerExportTools } from "./tools/exportTools";
import { registerFilterTools } from "./tools/filterTools";
import { registerInterceptTools, summarizeInterceptSnapshot } from "./tools/interceptTools";
import { registerPacketTools } from "./tools/packetTools";
import { registerScriptTools } from "./tools/scriptTools";
import { registerSessionActionTools } from "./tools/sessionActionTools";
import { registerSessionInspectionTools } from "./tools/sessionInspectionTools";
import { registerSessionTools } from "./tools/sessionTools";
import { attachMcpUsageTracker } from "./tools/toolUtils";
import { registerWorkspaceTools } from "./tools/workspaceTools";

export const MCP_SERVER_NAME = "cheese";
export const MCP_SERVER_VERSION = "0.3.0";

export const MCP_INSTRUCTIONS = [
  "Cheese is a local Minecraft: Java Edition packet workbench. This MCP server exposes the live capture, proxy, filters, codecs, event scripts, settings, and exports.",
  "Start with get_overview, then use get_search_syntax and search_packets (or list_packets) to find packets.",
  "Inspect packets with get_packet, get_packet_json, get_packet_hex, get_packet_field_map, get_packet_wiki, and get_packet_matches.",
  "Automate live traffic with event scripts: read get_script_api_reference, then list_scripts, get_script, save_script, set_script_enabled, get_script_logs, and delete_script. Scripts have Node.js access (require, process, fs, fetch) and can drop, rewrite, or send live packets; rewrite and send helpers validate packet syntax by default and expose explicit unsafe variants for deliberate malformed-packet testing.",
  "Intercept and edit live packets for proxied relay traffic or the active Mineflayer bot: read get_intercept_snapshot, manage pause rules with save_intercept_rule, delete_intercept_rule, and set_intercept_rule_enabled, and toggle interception with set_intercept_enabled. When a packet pauses, inspect it with get_intercept_packet and resolve it with resume_intercept_packet (optionally with edited dataJson, which is syntax-validated and normalized; pass unsafe: true only for deliberate malformed edits) or drop_intercept_packet. Enabling interception can freeze a live session until paused packets are resolved.",
  "A Cheese window handles one Minecraft session at a time: a Mineflayer bot and a proxied Minecraft session are mutually exclusive. Launch one exclusive Mineflayer bot per Cheese window with launch_bot (host, port, username or saved accountId, optional version; disconnect it before launching another, and stop listening/disconnect the proxied client first) and disconnect it with disconnect_bot; those two tools are bot-only. Every other session tool works for whichever session is active, the launched Mineflayer bot or the Minecraft client session connected through the Cheese proxy: inspect it with get_state and get_hud or granular get_position, get_window, get_inventory, get_scoreboard, get_chat, get_tab_list, get_entities, get_entity, get_block, and find_blocks; debug packets/GUIs/chat/scoreboards/entities/blocks with get_session_packets (raw hex via include_raw_hex, incremental after_sequence/since_ms), clear_session_packets, wait_for_packet, wait_for_chat, wait_for_window, wait_for_scoreboard, wait_for_entity, and wait_for_block; navigate with walk_to (A* pathfinding to coordinates), follow (follow a player or entity), and stop; drive it with chat, look, control, click_slot, select_slot, close_window, use_item, interact_block, place_block, break_block, attack_entity, interact_entity, and respawn; search packet definitions with search_syntax_packets, inspect packet field syntax with get_syntax_packet, compare versions with compare_packet_syntax, dry-run fields with validate_packet, send validated play packets with send_packet or validated sequences with send_packet_sequence (both reject invalid syntax and return warnings), inject synthetic clientbound packets into a proxied local client with inject_client_packet, or bypass validation with send_unsafe_packet (name/data encoder pass-through or raw_hex raw payload injection); and render it with screenshot, panorama, get_render_info, and install_render_assets. Wait tools return found/timedOut on timeout (and found false/cancelled when the session ends) instead of failing; wait_for_packet and get_session_packets cover both bot and proxy traffic including login/configuration, while the HUD/world waits follow live packet-derived state. For a proxied session, Cheese sends the action packets to the server, mirrors authoritative position/rotation updates to the real Minecraft client with synthetic server position packets, drops conflicting client movement/look packets while Cheese owns movement, and cancels synthetic teleport confirmations so real server teleports still confirm normally.",
  "Render packet-derived game views without a Minecraft client screenshot: screenshot and panorama render whichever Minecraft session is active in this window and return PNG/JPEG MCP image content with the world plus in-game HUD (scoreboard, boss bars, chat, action bar, title/subtitle, hotbar, hearts/armor/hunger/air/XP, tab list, menus, effects), with optional disk saving. get_state and get_hud inspect the active bot or proxied session; get_render_info reports engine and asset status; install_render_assets fetches optional player/mob models.",
  "Debug windows and session events at packet level with get_window (authoritative: true for the server packet snapshot and pending optimistic changes), get_player_inventory, describe_window, find_in_window, get_dialog, and submit_dialog; click with click_slot (optional state_id, changed_slots, or cursor_item overrides) or click_slot_and_wait; wait with wait_for_window_settle, wait_for_slot, wait_for_chat_regex, and collect_chat_until; inspect history and snapshots with get_window_history, diff_window, snapshot_window, diff_snapshot, start_capture, stop_capture, get_capture, get_window_events, and get_action_timeline; preview or send packets with preview_packet and send_packet_and_wait.",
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
  registerBotLifecycleTools(server, backend);
  registerSessionActionTools(server, backend);
  registerSessionTools(server, backend);
  registerSessionInspectionTools(server, backend);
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
        const bots = backend.getBotsSnapshot();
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
          bots: { total: bots.total, active: bots.active, ready: bots.ready },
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
                "event.modify()/setData() and cheese.sendToServer()/sendToClient() validate packet syntax and reject corrupted data; use modifyUnsafe()/setDataUnsafe() or sendToServerUnsafe()/sendToClientUnsafe() only for deliberate malformed-packet testing.",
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
    "monitor_session",
    {
      title: "Monitor and render a session",
      description:
        "Guide launching or checking a Mineflayer bot or proxied Minecraft session, inspecting its live HUD state, driving it, and returning a packet-rendered screenshot.",
      argsSchema: z.object({
        goal: z
          .string()
          .optional()
          .describe("What to observe or do with the bot, for example check chat."),
      }),
    },
    ({ goal }) =>
      tracked("prompt", "monitor_session", () => {
        const target = goal?.trim()
          ? `Goal: ${goal.trim()}.`
          : "Goal: inspect the active session's current view and HUD.";
        return {
          description:
            "Inspect the active bot or proxied session and render its packet-derived game view.",
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: [
                  target,
                  "Call get_state first; if no bot is active and the goal requires launching one, call launch_bot with the server host, port, and a username or saved accountId, then wait for state ready. When a proxied Minecraft session is active instead, the shared state and rendering tools inspect that session.",
                  "Call get_state to read position, navigation status, vitals, nearby entities, scoreboards, boss bars, chat, action bar, title, tab list, hotbar, effects, and any open menu. For focused debugging use get_position, get_window, get_inventory, get_scoreboard, get_chat, get_tab_list, get_entities, get_entity, get_block, and find_blocks.",
                  "Call screenshot (include_hud: true) to get the rendered PNG/JPEG image content; add showTabList for the tab list overlay and save: true to write it to disk. Use panorama for a wide world view.",
                  "Debug GUIs, scoreboards, chat, entities, blocks, and server bugs with wait_for_packet/get_session_packets (raw live traffic, both bots and proxied sessions; request raw hex with include_raw_hex and poll incrementally with after_sequence/since_ms; reset with clear_session_packets), wait_for_chat, wait_for_window, wait_for_scoreboard, wait_for_entity, and wait_for_block. Timeouts return found: false / timedOut: true so they can be used to prove a packet or update never arrived; a session ending returns found: false / cancelled: true. Inspect open menus with get_window (authoritative: true for packet-derived server state), describe_window, find_in_window, get_dialog, and get_player_inventory/get_inventory; drive menus with click_slot, click_slot_and_wait, wait_for_window_settle, wait_for_slot, submit_dialog, snapshot_window/diff_snapshot, get_window_history/diff_window, start_capture/stop_capture/get_capture, get_window_events, get_action_timeline, preview_packet, send_packet_and_wait, and wait_for_chat_regex/collect_chat_until.",
                  "Move the active bot or proxied session player with walk_to using coordinates from get_state/get_position (A* pathfinding around obstacles; waits for arrival by default), use follow to track a player or entity, and use stop to cancel navigation.",
                  "Use get_render_info if entities look missing; install_render_assets fetches the optional bedrock-samples pack. Use search_syntax_packets to find packets by field/type/enum/state/direction, get_syntax_packet and validate_packet before constructing raw packets, and compare_packet_syntax to check version differences. Only act on the live server with walk_to, follow, stop, chat, look, control, click_slot, select_slot, close_window, use_item, interact_block, place_block, break_block, attack_entity, interact_entity, respawn, send_packet (validated and warning-producing), send_packet_sequence (all steps prevalidated before sending, per-step results), inject_client_packet (synthetic clientbound only, proxied sessions only), or send_unsafe_packet (unchecked name/data or raw_hex payload) when the goal requires it; for a proxied session Cheese also keeps the real Minecraft client's position synchronized and suppresses conflicting client movement.",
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
