import type { McpServer } from "@modelcontextprotocol/server";
import { summarizeMcprSessions } from "@shared/contracts/captureFiles";
import type { PacketSummary } from "@shared/contracts/models";
import { z } from "zod";
import { fail } from "@/main/actionResult";
import type { AppService } from "@/main/app/AppService";
import { computeCaptureStats } from "@/renderer/lib/stats/statsCompute";
import { buildStatsReport } from "@/renderer/lib/stats/statsReport";
import {
  DESTRUCTIVE_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  registerJsonTool,
  unwrap,
  WRITE_ANNOTATIONS,
} from "./toolUtils";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesTextFilter(value: string | undefined, filter: string): boolean {
  if (!value) return false;
  const needle = filter.trim().toLowerCase();
  if (!needle) return true;
  const target = value.toLowerCase();
  if (/[*?]/.test(needle)) {
    const pattern = escapeRegExp(needle).replaceAll("\\*", ".*").replaceAll("\\?", ".");
    return new RegExp(`^${pattern}$`, "i").test(target);
  }
  return target.includes(needle);
}

function buildListStats(
  packets: readonly PacketSummary[],
  options: { sessionId?: number; query?: string; largestLimit: number },
) {
  let scoped = [...packets];
  if (options.sessionId !== undefined) {
    scoped = scoped.filter((packet) => packet.sessionId === options.sessionId);
  }
  return computeCaptureStats(scoped, { largestLimit: options.largestLimit });
}

export function registerPacketTools(server: McpServer, backend: AppService): void {
  registerJsonTool(
    server,
    "list_packets",
    {
      title: "List captured packets",
      description:
        "List captured packet summaries with structured filters and pagination. Use query for Cheese search syntax (packet:, dir:, state:, json:, hex:, size:, session:, and more), or the dedicated fields for simple filtering.",
      inputSchema: z.object({
        query: z.string().optional().describe("Optional Cheese search query filtering the list."),
        sessionId: z.number().int().nonnegative().optional(),
        direction: z.enum(["incoming", "outgoing"]).optional(),
        state: z.enum(["handshaking", "status", "login", "configuration", "play"]).optional(),
        version: z.string().optional().describe("Exact Minecraft version label."),
        name: z
          .string()
          .optional()
          .describe("Packet name substring or * / ? wildcard pattern (case-insensitive)."),
        channel: z
          .string()
          .optional()
          .describe("Custom payload channel substring or wildcard pattern."),
        metadataOnly: z.boolean().optional(),
        order: z.enum(["newest", "oldest"]).default("newest"),
        limit: z.number().int().min(1).max(500).default(100),
        offset: z.number().int().min(0).default(0),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => {
      let packets = backend.getBootstrap().packets;
      if (args.query?.trim()) {
        const ids = new Set(unwrap(backend.searchPackets(args.query)).matches.map((m) => m.id));
        packets = packets.filter((packet) => ids.has(packet.id));
      }
      if (args.sessionId !== undefined) {
        packets = packets.filter((packet) => packet.sessionId === args.sessionId);
      }
      if (args.direction !== undefined) {
        packets = packets.filter((packet) => packet.direction === args.direction);
      }
      if (args.state !== undefined) {
        packets = packets.filter((packet) => packet.state === args.state);
      }
      if (args.version !== undefined) {
        packets = packets.filter((packet) => packet.version === args.version);
      }
      if (args.name !== undefined) {
        packets = packets.filter((packet) => matchesTextFilter(packet.name, args.name ?? ""));
      }
      if (args.channel !== undefined) {
        packets = packets.filter((packet) => matchesTextFilter(packet.channel, args.channel ?? ""));
      }
      if (args.metadataOnly !== undefined) {
        packets = packets.filter((packet) => (packet.metadataOnly === true) === args.metadataOnly);
      }
      const ordered =
        args.order === "newest"
          ? [...packets].sort(
              (left, right) => right.timestamp - left.timestamp || right.id - left.id,
            )
          : [...packets].sort(
              (left, right) => left.timestamp - right.timestamp || left.id - right.id,
            );
      return {
        total: ordered.length,
        offset: args.offset,
        limit: args.limit,
        order: args.order,
        packets: ordered.slice(args.offset, args.offset + args.limit),
      };
    },
  );

  registerJsonTool(
    server,
    "search_packets",
    {
      title: "Search captured packets",
      description:
        "Search metadata and payload content with Cheese's query language (packet:, channel:, id:, dir:, state:, origin:, session:, version:, size:, in:, strings:, json:, hex:, AND/OR/NOT, wildcards, regex). Returns matching packet ids with per-view match counts plus the packet summaries. Call get_search_syntax for the full reference and get_packet_matches for exact match offsets.",
      inputSchema: z.object({
        query: z.string().describe("Cheese packet search query."),
        limit: z.number().int().min(1).max(500).default(50),
        offset: z.number().int().min(0).default(0),
        order: z.enum(["newest", "oldest"]).default("oldest"),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => {
      const data = unwrap(backend.searchPackets(args.query));
      const summaryById = new Map(
        backend.getBootstrap().packets.map((packet) => [packet.id, packet] as const),
      );
      const matches = data.matches.map((match) => ({
        ...match,
        packet: summaryById.get(match.id) ?? null,
      }));
      if (args.order === "newest") {
        matches.sort(
          (left, right) =>
            (right.packet?.timestamp ?? 0) - (left.packet?.timestamp ?? 0) || right.id - left.id,
        );
      } else {
        matches.sort((left, right) => left.id - right.id);
      }
      return {
        query: data.query,
        total: matches.length,
        offset: args.offset,
        limit: args.limit,
        order: args.order,
        matches: matches.slice(args.offset, args.offset + args.limit),
      };
    },
  );

  registerJsonTool(
    server,
    "get_packet_previews",
    {
      title: "Get compact row previews",
      description:
        "Return compact one-line decoded-field previews for up to 256 packet ids, matching the Monitor packet list rows.",
      inputSchema: z.object({
        ids: z.array(z.number().int().positive()).min(1).max(256),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ ids }) => unwrap(backend.getPacketPreviews(ids)),
  );

  registerJsonTool(
    server,
    "get_packet_detail",
    {
      title: "Get packet detail",
      description:
        "Return one packet's full summary, lazy validation result, and compact Hex/JSON/Strings preview.",
      inputSchema: z.object({ id: z.number().int().positive() }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ id }) => {
      const result = unwrap(backend.getPacketDetail(id));
      if (!result.detail) {
        unwrap(
          fail("packet_not_found", "Packet not found", `Packet #${id} is not in the capture.`),
        );
      }
      return result.detail;
    },
  );

  registerJsonTool(
    server,
    "get_packet",
    {
      title: "Get packet bundle",
      description:
        "Convenience tool returning one packet's detail plus optional complete decoded JSON, full hex dump, field-to-byte map, and Minecraft Wiki target. Choose the include flags to control payload size.",
      inputSchema: z.object({
        id: z.number().int().positive(),
        includeJson: z.boolean().default(true),
        includeHex: z.boolean().default(false),
        includeFieldMap: z.boolean().default(false),
        includeWiki: z.boolean().default(true),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ id, includeJson, includeHex, includeFieldMap, includeWiki }) => {
      const detail = unwrap(backend.getPacketDetail(id)).detail;
      if (!detail) {
        unwrap(
          fail("packet_not_found", "Packet not found", `Packet #${id} is not in the capture.`),
        );
      }
      const warnings: string[] = [];
      const result: Record<string, unknown> = {
        detail,
        metadataOnly: detail?.metadataOnly === true,
      };
      if (includeJson) {
        const json = backend.getPacketFullJson(id);
        if (json.ok) {
          try {
            result.decoded = JSON.parse(json.data.json) as unknown;
          } catch {
            result.decoded = json.data.json;
          }
        } else {
          warnings.push(`Decoded JSON unavailable: ${json.error.message}`);
        }
      }
      if (includeHex) {
        const hex = backend.getPacketFullHex(id);
        if (hex.ok) result.hex = hex.data;
        else warnings.push(`Hex unavailable: ${hex.error.message}`);
      }
      if (includeFieldMap) {
        const fieldMap = backend.getPacketFieldMap(id);
        if (fieldMap.ok) result.fieldMap = fieldMap.data.fieldMap;
        else warnings.push(`Field map unavailable: ${fieldMap.error.message}`);
      }
      if (includeWiki) {
        const wiki = backend.getPacketWikiTarget(id);
        if (wiki.ok) result.wiki = wiki.data.target;
        else warnings.push(`Wiki target unavailable: ${wiki.error.message}`);
      }
      return { id, ...result, warnings };
    },
  );

  registerJsonTool(
    server,
    "get_packet_json",
    {
      title: "Get full packet JSON",
      description:
        "Return the complete untruncated sanitised decoded JSON for one packet (parsed as data, not a string).",
      inputSchema: z.object({ id: z.number().int().positive() }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ id }) => {
      const result = unwrap(backend.getPacketFullJson(id));
      try {
        return { id, data: JSON.parse(result.json) as unknown, length: result.length };
      } catch {
        return { id, data: result.json, length: result.length, rawText: true };
      }
    },
  );

  registerJsonTool(
    server,
    "get_packet_hex",
    {
      title: "Get full packet hex",
      description:
        "Return the complete untruncated hex dump, raw hex bytes, and byte length for one packet.",
      inputSchema: z.object({ id: z.number().int().positive() }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ id }) => ({ id, ...unwrap(backend.getPacketFullHex(id)) }),
  );

  registerJsonTool(
    server,
    "get_packet_field_map",
    {
      title: "Get packet field map",
      description:
        "Return field-to-byte spans for one packet: packet id header range and decoded JSON path spans inside the raw payload.",
      inputSchema: z.object({ id: z.number().int().positive() }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ id }) => ({ id, fieldMap: unwrap(backend.getPacketFieldMap(id)).fieldMap }),
  );

  registerJsonTool(
    server,
    "get_packet_wiki",
    {
      title: "Get packet Minecraft Wiki link",
      description:
        "Resolve one captured packet to its version-aware Minecraft Wiki protocol section, including URL, anchor, match quality, and notes.",
      inputSchema: z.object({ id: z.number().int().positive() }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ id }) => unwrap(backend.getPacketWikiTarget(id)).target,
  );

  registerJsonTool(
    server,
    "get_packet_matches",
    {
      title: "Get packet match locations",
      description:
        "Return exact match locations inside one packet for a search query: Hex byte ranges, Strings byte ranges, JSON paths/offsets, counts, and truncation flag.",
      inputSchema: z.object({
        id: z.number().int().positive(),
        query: z.string(),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ id, query }) => unwrap(backend.getPacketMatches(id, query)),
  );

  registerJsonTool(
    server,
    "get_stats",
    {
      title: "Get capture statistics",
      description:
        "Compute traffic statistics (totals, directions, packet breakdowns, states, size distribution, percentiles, sessions, entity stats and player skins) for the whole capture or a session/query scope, with an optional Markdown report.",
      inputSchema: z.object({
        sessionId: z.number().int().nonnegative().optional(),
        query: z.string().optional().describe("Optional search query limiting packets in scope."),
        largestLimit: z.number().int().min(0).max(100).default(5),
        includeReport: z.boolean().default(true),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => {
      let packets: PacketSummary[] = backend.getBootstrap().packets;
      if (args.query?.trim()) {
        const ids = new Set(unwrap(backend.searchPackets(args.query)).matches.map((m) => m.id));
        packets = packets.filter((packet) => ids.has(packet.id));
      }
      const stats = buildListStats(packets, {
        ...(args.sessionId !== undefined ? { sessionId: args.sessionId } : {}),
        ...(args.query !== undefined ? { query: args.query } : {}),
        largestLimit: args.largestLimit,
      });
      const scopeLabel =
        args.sessionId !== undefined ? `session ${args.sessionId}` : "All sessions";
      return {
        scope: {
          sessionId: args.sessionId ?? null,
          query: args.query ?? null,
          packets: stats.totalPackets,
        },
        stats,
        ...(args.includeReport
          ? { report: buildStatsReport(stats, { scopeLabel, generatedAt: Date.now() }) }
          : {}),
      };
    },
  );

  registerJsonTool(
    server,
    "list_sessions",
    {
      title: "List capture sessions",
      description:
        "List captured sessions with version, packet counts, bytes, duration, top packet, and ReplayMod export eligibility.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => {
      const packets = backend.getBootstrap().packets;
      const stats = computeCaptureStats(packets);
      const mcpr = new Map(
        summarizeMcprSessions(packets).map((session) => [session.sessionId, session] as const),
      );
      return {
        total: stats.sessions.length,
        sessions: stats.sessions.map((session) => {
          const replay = mcpr.get(session.sessionId);
          return {
            ...session,
            mcpr: {
              recordablePackets: replay?.recordablePackets ?? 0,
              omittedPackets: replay?.omittedPackets ?? 0,
              omittedOutgoing: replay?.omittedOutgoing ?? 0,
              omittedMetadataOnly: replay?.omittedMetadataOnly ?? 0,
              omittedOtherState: replay?.omittedOtherState ?? 0,
              omittedLoginHandshake: replay?.omittedLoginHandshake ?? 0,
              exportable: (replay?.recordablePackets ?? 0) > 0,
            },
          };
        }),
      };
    },
  );

  registerJsonTool(
    server,
    "delete_packet",
    {
      title: "Delete captured packet",
      description: "Remove one packet from the in-memory capture.",
      inputSchema: z.object({ id: z.number().int().positive() }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) => unwrap(backend.deletePacket(id)),
  );

  registerJsonTool(
    server,
    "clear_packets",
    {
      title: "Clear capture",
      description: "Delete every captured packet from memory. Consider exporting first.",
      inputSchema: z.object({}),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    () => unwrap(backend.clearPackets()),
  );

  registerJsonTool(
    server,
    "save_packet",
    {
      title: "Save one packet to JSON",
      description:
        "Write one packet as a standalone cheese-packet@1 JSON document (summary, decoded data, raw hex) to the default export folder or an absolute directory.",
      inputSchema: z.object({
        id: z.number().int().positive(),
        directory: z
          .string()
          .optional()
          .describe("Optional absolute folder path; omit for Downloads/Cheese."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ id, directory }) =>
      unwrap(await backend.savePacket(id, directory === undefined ? undefined : directory)),
  );

  registerJsonTool(
    server,
    "export_capture",
    {
      title: "Export capture or replay",
      description:
        "Export the whole capture as a .cheese archive (format=cheese) or one session as a ReplayMod .mcpr replay (format=mcpr with sessionId). Writes to Downloads/Cheese unless directory is provided.",
      inputSchema: z.object({
        format: z.enum(["cheese", "mcpr"]),
        sessionId: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe("Required when format is mcpr; see list_sessions."),
        directory: z.string().optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ format, sessionId, directory }) => {
      if (format === "cheese") {
        return unwrap(
          await backend.exportCapture({
            format: "cheese",
            ...(directory !== undefined ? { directory } : {}),
          }),
        );
      }
      if (sessionId === undefined) {
        return unwrap(
          fail(
            "invalid_export",
            "Could not export replay",
            "Choose a sessionId from list_sessions to export a ReplayMod replay.",
          ),
        );
      }
      return unwrap(
        await backend.exportCapture({
          format: "mcpr",
          sessionId,
          ...(directory !== undefined ? { directory } : {}),
        }),
      );
    },
  );

  registerJsonTool(
    server,
    "import_capture",
    {
      title: "Import capture or replay",
      description:
        "Import a .cheese capture or ReplayMod .mcpr replay from an absolute path. Use append to keep current packets or replace to clear them first.",
      inputSchema: z.object({
        path: z.string().describe("Absolute path to a .cheese or .mcpr file."),
        mode: z.enum(["append", "replace"]).default("append"),
      }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ path, mode }) => unwrap(await backend.importCapture({ path, mode })),
  );
}
