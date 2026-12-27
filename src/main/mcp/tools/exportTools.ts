import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AppService } from "@/main/app/AppService";
import {
  exportCodecsFile,
  exportEverythingBundle,
  exportFiltersFile,
  exportPacketsFile,
  exportStatsFile,
} from "@/main/mcp/exports";
import { registerJsonTool, unwrap, WRITE_ANNOTATIONS } from "./toolUtils";

const directoryField = z
  .string()
  .optional()
  .describe("Optional absolute export folder path; omit for Downloads/Cheese.");

export function registerExportTools(server: McpServer, backend: AppService): void {
  registerJsonTool(
    server,
    "export_packets",
    {
      title: "Export packets as JSON, JSONL, or CSV",
      description:
        "Write captured packets to one file. Scope with an optional search query and/or sessionId. Includes full metadata, optional decoded JSON, and optional raw hex bytes per packet. Writes to Downloads/Cheese unless directory is provided.",
      inputSchema: z.object({
        format: z.enum(["json", "jsonl", "csv"]).default("json"),
        query: z.string().optional().describe("Optional Cheese search query limiting packets."),
        sessionId: z.number().int().nonnegative().optional(),
        includeDecoded: z.boolean().default(true),
        includeRawHex: z.boolean().default(true),
        directory: directoryField,
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) =>
      unwrap(
        await exportPacketsFile(backend, {
          format: args.format,
          ...(args.query !== undefined ? { query: args.query } : {}),
          ...(args.sessionId !== undefined ? { sessionId: args.sessionId } : {}),
          includeDecoded: args.includeDecoded,
          includeRawHex: args.includeRawHex,
          ...(args.directory !== undefined ? { directory: args.directory } : {}),
        }),
      ),
  );

  registerJsonTool(
    server,
    "export_stats",
    {
      title: "Export capture statistics",
      description:
        "Write traffic statistics as JSON or a Markdown report, optionally scoped to one session and/or search query. Writes to Downloads/Cheese unless directory is provided.",
      inputSchema: z.object({
        format: z.enum(["json", "md"]).default("md"),
        sessionId: z.number().int().nonnegative().optional(),
        query: z.string().optional(),
        directory: directoryField,
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) =>
      unwrap(
        await exportStatsFile(backend, {
          format: args.format,
          ...(args.sessionId !== undefined ? { sessionId: args.sessionId } : {}),
          ...(args.query !== undefined ? { query: args.query } : {}),
          ...(args.directory !== undefined ? { directory: args.directory } : {}),
        }),
      ),
  );

  registerJsonTool(
    server,
    "export_filters",
    {
      title: "Export saved filters",
      description:
        "Write saved filters as an importable cheese-filters@1 JSON file to Downloads/Cheese or an absolute directory.",
      inputSchema: z.object({ directory: directoryField }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ directory }) =>
      unwrap(await exportFiltersFile(backend, directory !== undefined ? { directory } : {})),
  );

  registerJsonTool(
    server,
    "export_codecs",
    {
      title: "Export custom codecs",
      description:
        "Write custom payload codecs as an importable cheese-codecs@1 JSON file to Downloads/Cheese or an absolute directory.",
      inputSchema: z.object({ directory: directoryField }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ directory }) =>
      unwrap(await exportCodecsFile(backend, directory !== undefined ? { directory } : {})),
  );

  registerJsonTool(
    server,
    "export_text_file",
    {
      title: "Export custom text file",
      description:
        "Write caller-provided text as a .json, .md, or .txt file (up to 16 MiB) to Downloads/Cheese or an absolute directory. Useful for custom reports built from search/stat results.",
      inputSchema: z.object({
        baseName: z
          .string()
          .describe(
            "Safe file name without extension (letters, numbers, spaces, dashes, underscores).",
          ),
        extension: z.enum(["json", "md", "txt"]),
        content: z.string(),
        directory: directoryField,
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ baseName, extension, content, directory }) =>
      unwrap(
        await backend.writeExportFile({
          baseName,
          extension,
          content,
          ...(directory !== undefined ? { directory } : {}),
        }),
      ),
  );

  registerJsonTool(
    server,
    "export_everything",
    {
      title: "Export everything",
      description:
        "Create a timestamped cheese-everything folder containing: capture.cheese archive, per-session ReplayMod .mcpr replays, full packets.jsonl (decoded + raw hex), stats.json, stats.md, importable filters.json + filter-config.json, importable codecs.json, scripts.json, settings.json, redacted preferences.json + accounts.json, catalog.json, packet-types.json for captured versions, log files (includeLogs=true), and manifest.json. Use this for a complete backup or to hand the capture to another tool.",
      inputSchema: z.object({
        directory: directoryField,
        includeLogs: z
          .boolean()
          .default(true)
          .describe("Copy files from the resolved log folder when logging files exist."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ directory, includeLogs }) =>
      unwrap(
        await exportEverythingBundle(backend, {
          ...(directory !== undefined ? { directory } : {}),
          includeLogs,
        }),
      ),
  );
}
