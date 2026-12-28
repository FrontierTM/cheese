import type { McpServer } from "@modelcontextprotocol/server";
import { FILTER_COLORS } from "@shared/contracts/models";
import { z } from "zod";
import type { AppService } from "@/main/app/AppService";
import {
  DESTRUCTIVE_ANNOTATIONS,
  IDEMPOTENT_WRITE_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  registerJsonTool,
  unwrap,
  WRITE_ANNOTATIONS,
} from "./toolUtils";

const protocolStateSchema = z.enum(["handshaking", "status", "login", "configuration", "play"]);
const directionSchema = z.enum(["incoming", "outgoing"]);

const filterInputSchema = z.object({
  name: z.string().describe("Unique filter name (up to 48 characters)."),
  description: z.string().describe("Short description (up to 160 characters)."),
  query: z.string().describe("Cheese search query the rule matches."),
  color: z.enum(FILTER_COLORS),
  enabled: z.boolean(),
  actions: z.object({
    highlight: z.boolean().describe("Tint matching rows in the Monitor list."),
    alert: z.enum(["off", "toast", "desktop"]),
    capture: z
      .enum(["keep", "ignore"])
      .describe("ignore drops metadata-matching packets before capture."),
  }),
});

const filterProfileInputSchema = z.object({
  name: z.string(),
  description: z.string(),
});

const hiddenPacketTypeSchema = z.object({
  name: z.string(),
  state: protocolStateSchema,
  direction: directionSchema,
  packetId: z.number().int().min(0).max(0xffffffff).optional(),
});

const detailLevelSchema = z.enum(["full", "metadata", "off"]);
const detailLevelsSchema = z.object({
  handshaking: z.object({ incoming: detailLevelSchema, outgoing: detailLevelSchema }),
  status: z.object({ incoming: detailLevelSchema, outgoing: detailLevelSchema }),
  login: z.object({ incoming: detailLevelSchema, outgoing: detailLevelSchema }),
  configuration: z.object({ incoming: detailLevelSchema, outgoing: detailLevelSchema }),
  play: z.object({ incoming: detailLevelSchema, outgoing: detailLevelSchema }),
});

export function registerFilterTools(server: McpServer, backend: AppService): void {
  registerJsonTool(
    server,
    "get_filter_config",
    {
      title: "Get filter configuration",
      description:
        "Return saved filter rules, hidden packet types, per-state/direction capture detail levels, named filter profiles, active profile id, and recent searches.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => backend.getFilterFileSnapshot(),
  );

  registerJsonTool(
    server,
    "evaluate_filters",
    {
      title: "Evaluate saved filters",
      description:
        "Evaluate every saved filter rule against the current capture and return matching packet ids, content match totals, and capture exclusion/skip counters.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => unwrap(backend.evaluateFilters()),
  );

  registerJsonTool(
    server,
    "create_filter",
    {
      title: "Create saved filter",
      description:
        "Create a saved observational filter rule for highlights, alerts, or metadata-based capture exclusion.",
      inputSchema: z.object({ filter: filterInputSchema }),
      annotations: WRITE_ANNOTATIONS,
    },
    ({ filter }) => unwrap(backend.createFilter(filter)),
  );

  registerJsonTool(
    server,
    "update_filter",
    {
      title: "Update saved filter",
      description: "Replace the editable fields of an existing saved filter rule.",
      inputSchema: z.object({ id: z.string(), filter: filterInputSchema }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    ({ id, filter }) => unwrap(backend.updateFilter(id, filter)),
  );

  registerJsonTool(
    server,
    "delete_filter",
    {
      title: "Delete saved filter",
      description: "Remove one saved filter rule from the live configuration.",
      inputSchema: z.object({ id: z.string() }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) => unwrap(backend.deleteFilter(id)),
  );

  registerJsonTool(
    server,
    "set_filter_enabled",
    {
      title: "Enable or disable saved filter",
      description: "Toggle whether one saved filter rule is active.",
      inputSchema: z.object({ id: z.string(), enabled: z.boolean() }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    ({ id, enabled }) => unwrap(backend.setFilterEnabled(id, enabled)),
  );

  registerJsonTool(
    server,
    "import_filters",
    {
      title: "Import saved filters",
      description:
        "Import filter rules from an array. mode=merge appends/updates by name; mode=replace replaces existing rules.",
      inputSchema: z.object({
        rules: z.array(filterInputSchema),
        mode: z.enum(["merge", "replace"]).default("merge"),
      }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ rules, mode }) => unwrap(backend.importFilters(rules, mode)),
  );

  registerJsonTool(
    server,
    "save_recent_searches",
    {
      title: "Save recent searches",
      description: "Replace the persisted recent search list (trimmed, unique, max 8).",
      inputSchema: z.object({ recents: z.array(z.string()) }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    ({ recents }) => unwrap(backend.saveRecentSearches(recents)),
  );

  registerJsonTool(
    server,
    "set_hidden_packet_types",
    {
      title: "Set hidden packet types",
      description:
        "Set the view-only hidden packet type entries for one Minecraft version. This only hides rows in the Monitor view.",
      inputSchema: z.object({
        version: z.string(),
        entries: z.array(hiddenPacketTypeSchema),
      }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    ({ version, entries }) => unwrap(backend.setHiddenPacketTypes(version, entries)),
  );

  registerJsonTool(
    server,
    "apply_hidden_preset",
    {
      title: "Apply hidden packet preset",
      description:
        "Apply a built-in hidden packet type preset (defaults, movement, only-movement, all) for one Minecraft version.",
      inputSchema: z.object({
        version: z.string(),
        preset: z.enum(["defaults", "movement", "only-movement", "all"]),
      }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    ({ version, preset }) => unwrap(backend.applyHiddenPreset(version, preset)),
  );

  registerJsonTool(
    server,
    "clear_hidden_packet_types",
    {
      title: "Clear hidden packet types",
      description:
        "Clear view-only hidden packet type lists for all versions, or only the versions listed.",
      inputSchema: z.object({ versions: z.array(z.string()).optional() }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    ({ versions }) => unwrap(backend.clearHiddenPacketTypes(versions)),
  );

  registerJsonTool(
    server,
    "set_capture_detail_levels",
    {
      title: "Set capture detail levels",
      description:
        "Set how much data is retained for new packets per protocol state and direction: full (summary + raw + decoded), metadata (summary only), or off (skip capture).",
      inputSchema: z.object({ detailLevels: detailLevelsSchema }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    ({ detailLevels }) => unwrap(backend.setCaptureDetailLevels(detailLevels)),
  );

  registerJsonTool(
    server,
    "create_filter_profile",
    {
      title: "Create filter profile",
      description:
        "Create a named snapshot profile of the current filters, hidden packet types, and capture detail levels.",
      inputSchema: z.object({ profile: filterProfileInputSchema }),
      annotations: WRITE_ANNOTATIONS,
    },
    ({ profile }) => unwrap(backend.createFilterProfile(profile)),
  );

  registerJsonTool(
    server,
    "duplicate_filter_profile",
    {
      title: "Duplicate filter profile",
      description: "Duplicate an existing named filter profile.",
      inputSchema: z.object({ id: z.string() }),
      annotations: WRITE_ANNOTATIONS,
    },
    ({ id }) => unwrap(backend.duplicateFilterProfile(id)),
  );

  registerJsonTool(
    server,
    "update_filter_profile",
    {
      title: "Update filter profile metadata",
      description: "Rename or re-describe a named filter profile without changing its snapshot.",
      inputSchema: z.object({ id: z.string(), profile: filterProfileInputSchema }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    ({ id, profile }) => unwrap(backend.updateFilterProfile(id, profile)),
  );

  registerJsonTool(
    server,
    "delete_filter_profile",
    {
      title: "Delete filter profile",
      description: "Delete a named filter profile.",
      inputSchema: z.object({ id: z.string() }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) => unwrap(backend.deleteFilterProfile(id)),
  );

  registerJsonTool(
    server,
    "activate_filter_profile",
    {
      title: "Activate filter profile",
      description:
        "Apply a named filter profile's filters, hidden packet types, and capture detail levels to the live configuration.",
      inputSchema: z.object({ id: z.string() }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) => unwrap(backend.activateFilterProfile(id)),
  );

  registerJsonTool(
    server,
    "overwrite_filter_profile",
    {
      title: "Overwrite filter profile",
      description:
        "Replace a named profile's snapshot with the current live filters, hidden packet types, and detail levels.",
      inputSchema: z.object({ id: z.string() }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) => unwrap(backend.overwriteFilterProfile(id)),
  );

  registerJsonTool(
    server,
    "list_codecs",
    {
      title: "List payload codecs",
      description:
        "Return the full codec catalog (built-in and custom declarative payload codecs) with sources, enabled state, channels, and definitions.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => ({ codecs: backend.getCodecsCatalog() }),
  );

  registerJsonTool(
    server,
    "import_codecs",
    {
      title: "Import payload codecs",
      description:
        "Import custom declarative codecs from a cheese-codecs@1 JSON manifest string. mode=merge merges/updates by id; mode=replace replaces custom codecs.",
      inputSchema: z.object({
        manifest: z.string().describe("JSON manifest string in cheese-codecs@1 format."),
        mode: z.enum(["merge", "replace"]).default("merge"),
      }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ manifest, mode }) => unwrap(backend.importCodecs(manifest, mode)),
  );

  registerJsonTool(
    server,
    "save_codec",
    {
      title: "Create or update custom codec",
      description:
        "Validate and save one custom declarative payload codec definition. Pass originalId to rename/edit an existing custom codec; null creates a new one.",
      inputSchema: z.object({
        codec: z
          .record(z.string(), z.unknown())
          .describe(
            "PayloadCodecDefinition: id, name, description, channels, states, directions, versions, fields.",
          ),
        originalId: z.union([z.string(), z.null()]).default(null),
      }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    ({ codec, originalId }) => unwrap(backend.saveCodec(codec, originalId)),
  );

  registerJsonTool(
    server,
    "delete_codec",
    {
      title: "Delete custom codec",
      description: "Delete one custom payload codec. Built-in codecs cannot be deleted.",
      inputSchema: z.object({ id: z.string() }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) => unwrap(backend.deleteCodec(id)),
  );

  registerJsonTool(
    server,
    "set_codec_enabled",
    {
      title: "Enable or disable custom codec",
      description: "Toggle whether one custom payload codec is active.",
      inputSchema: z.object({ id: z.string(), enabled: z.boolean() }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    ({ id, enabled }) => unwrap(backend.setCodecEnabled(id, enabled)),
  );
}
