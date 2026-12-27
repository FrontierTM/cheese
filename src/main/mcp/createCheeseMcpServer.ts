import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AppService } from "@/main/app/AppService";
import { computeCaptureStats } from "@/renderer/lib/stats/statsCompute";
import { buildSearchSyntaxMarkdown } from "./searchSyntax";
import { registerExportTools } from "./tools/exportTools";
import { registerFilterTools } from "./tools/filterTools";
import { registerPacketTools } from "./tools/packetTools";
import { registerWorkspaceTools } from "./tools/workspaceTools";

export const MCP_SERVER_NAME = "cheese";
export const MCP_SERVER_VERSION = "0.1.0";

export const MCP_INSTRUCTIONS = [
  "Cheese is a local Minecraft: Java Edition packet workbench. This MCP server exposes the live capture, proxy, filters, codecs, settings, and exports.",
  "Start with get_overview, then use get_search_syntax and search_packets (or list_packets) to find packets.",
  "Inspect packets with get_packet, get_packet_json, get_packet_hex, get_packet_field_map, get_packet_wiki, and get_packet_matches.",
  "Analyze traffic with get_stats and list_sessions. Export single packets with save_packet, packet data with export_packets, captures with export_capture, and a complete backup bundle with export_everything.",
  "Read tools are safe; write/destructive tools change live app state (settings, capture, filters, proxy, accounts) and should only be used when the user asks for that change.",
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

export function createCheeseMcpServer(backend: AppService): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    {
      instructions: MCP_INSTRUCTIONS,
      capabilities: { tools: {}, resources: {}, prompts: {} },
    },
  );

  registerWorkspaceTools(server, backend);
  registerPacketTools(server, backend);
  registerFilterTools(server, backend);
  registerExportTools(server, backend);

  server.registerResource(
    "overview",
    "cheese://overview",
    {
      title: "Cheese workspace overview",
      description: "Live proxy, capture, and configuration summary as JSON.",
      mimeType: "application/json",
    },
    async (uri) => {
      const bootstrap = backend.getBootstrap();
      const stats = computeCaptureStats(bootstrap.packets);
      return jsonResource(uri, {
        proxy: bootstrap.proxy,
        capture: {
          packets: stats.totalPackets,
          sessions: stats.sessions.length,
          bytes: stats.totalBytes,
          generation: bootstrap.captureGeneration,
        },
        settings: bootstrap.settings,
        preferences: {
          ...bootstrap.preferences,
          mcp: { ...bootstrap.preferences.mcp, authToken: "[redacted]" },
        },
        mcpServer: backend.getMcpStatus(),
      });
    },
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
    async (uri) => jsonResource(uri, backend.getFilterFileSnapshot()),
  );

  server.registerResource(
    "codecs",
    "cheese://codecs",
    {
      title: "Cheese codec catalog",
      description: "Built-in and custom payload codecs as JSON.",
      mimeType: "application/json",
    },
    async (uri) => jsonResource(uri, { codecs: backend.getCodecsCatalog() }),
  );

  server.registerResource(
    "stats",
    "cheese://stats",
    {
      title: "Cheese capture statistics",
      description: "Live traffic statistics for the whole in-memory capture as JSON.",
      mimeType: "application/json",
    },
    async (uri) => jsonResource(uri, computeCaptureStats(backend.getBootstrap().packets)),
  );

  server.registerResource(
    "search-syntax",
    "cheese://search-syntax",
    {
      title: "Cheese packet search syntax",
      description: "Markdown reference for the packet search query language.",
      mimeType: "text/markdown",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "text/markdown",
          text: buildSearchSyntaxMarkdown(),
        },
      ],
    }),
  );

  server.registerPrompt(
    "analyze_capture",
    {
      title: "Analyze the current capture",
      description: "Guide an analysis of the captured traffic, optionally scoped to one session.",
      argsSchema: z.object({
        goal: z.string().optional().describe("What to look for, for example errors or chat."),
        sessionId: z.string().optional().describe("Optional session id to focus on."),
      }),
    },
    ({ goal, sessionId }) => {
      const bootstrap = backend.getBootstrap();
      const stats = computeCaptureStats(bootstrap.packets);
      const scope = sessionId
        ? `Focus on session ${sessionId}.`
        : "Cover all sessions in the capture.";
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
                `${target} ${scope}`,
                `Current capture: ${stats.totalPackets} packets across ${stats.sessions.length} sessions (${stats.totalBytes} bytes).`,
                "Workflow: call get_overview, get_search_syntax, get_stats, and search_packets; inspect interesting packets with get_packet / get_packet_json / get_packet_hex; call get_packet_wiki when protocol context helps; offer export_everything or export_packets for deliverables.",
              ].join("\n"),
            },
          },
        ],
      };
    },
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
    ({ query }) => ({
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
    }),
  );

  return server;
}
