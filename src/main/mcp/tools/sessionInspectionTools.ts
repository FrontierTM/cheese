import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AppService } from "@/main/app/AppService";
import { toJsonSafe } from "@/main/capture/preview/jsonSafe";
import { buildPacketFieldMap } from "@/main/protocol/fieldMap";
import { comparePacketSyntax } from "@/main/protocol/packetCompare";
import { searchPacketSyntax } from "@/main/protocol/packetSearch";
import { deserializePacket } from "@/main/protocol/packetSerialize";
import { getPacketSyntax, validateAndEncodePacket } from "@/main/protocol/packetSyntax";
import { toCheeseError } from "./imageToolSupport";
import { blockCoordinates } from "./sessionSchemas";
import {
  CheeseToolError,
  IDEMPOTENT_WRITE_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  registerJsonTool,
  WRITE_ANNOTATIONS,
} from "./toolUtils";

const packetFilterFields = {
  direction: z
    .enum(["incoming", "outgoing"])
    .optional()
    .describe("Packet leg: incoming is server to client, outgoing is client/serverbot to server."),
  state: z
    .enum(["handshaking", "status", "login", "configuration", "play"])
    .optional()
    .describe("Optional protocol state filter."),
  name: z
    .string()
    .min(1)
    .max(120)
    .optional()
    .describe("Packet name substring or * / ? wildcard pattern (case-insensitive)."),
  contains: z
    .string()
    .min(1)
    .max(300)
    .optional()
    .describe("Case-insensitive substring searched inside the decoded packet JSON."),
  regex: z
    .string()
    .min(1)
    .max(500)
    .optional()
    .describe("Regular expression tested against the decoded packet JSON."),
  case_sensitive: z
    .boolean()
    .default(false)
    .describe("Make contains and regex matching case-sensitive (default false)."),
};

const timeoutField = z
  .number()
  .int()
  .min(50)
  .max(120_000)
  .default(10_000)
  .describe("Maximum wait in milliseconds (50–120000, default 10000).");

const protocolStateSchema = z.enum(["handshaking", "status", "login", "configuration", "play"]);
const packetDirectionSchema = z.enum(["outgoing", "incoming"]);

const windowPredicateFields = {
  window_id: z.number().int().min(0).max(255).optional().describe("Expected window id."),
  type: z.string().min(1).max(120).optional().describe("Window type substring or wildcard."),
  title: z.string().min(1).max(120).optional().describe("Window title substring or wildcard."),
  slot: z.number().int().min(0).max(200).optional().describe("Window slot index to inspect."),
  slot_empty: z.boolean().optional().describe("Match when the selected slot is empty."),
  item: z.string().min(1).max(120).optional().describe("Item name/lore/window item filter."),
};

const windowFilterSchema = {
  since_sequence: z.number().int().min(0).optional().describe("Only events after this sequence."),
  since_ms: z.number().int().min(0).optional().describe("Only events at/after this Unix epoch ms."),
  window_id: z
    .number()
    .int()
    .min(0)
    .max(255)
    .optional()
    .describe("Only events for this window id."),
  limit: z.number().int().min(1).max(500).default(200).describe("Maximum events to return."),
  order: z.enum(["oldest", "newest"]).default("oldest").describe("Event order."),
};

function resolvePacketVersion(backend: AppService, version?: string): string {
  return (
    version ?? backend.getActiveSessionService().getActiveVersion() ?? backend.getSettings().version
  );
}

function previewPacket(
  backend: AppService,
  input: {
    name: string;
    data: Record<string, unknown>;
    version?: string;
    state: z.infer<typeof protocolStateSchema>;
    direction: z.infer<typeof packetDirectionSchema>;
    include_example: boolean;
  },
) {
  const version = resolvePacketVersion(backend, input.version);
  const result = validateAndEncodePacket({
    version,
    state: input.state,
    direction: input.direction,
    name: input.name,
    data: input.data,
  });
  const syntax = getPacketSyntax({
    version,
    state: input.state,
    direction: input.direction,
    name: input.name,
  });
  if (!result.ok) {
    return {
      valid: false,
      sendable: result.sendable,
      version: result.version,
      state: result.state,
      direction: result.direction,
      name: result.name,
      packetId: result.packetId,
      normalizedData: null,
      rawBytes: 0,
      rawHex: null,
      decoded: null,
      fieldMap: null,
      schema: syntax.ok
        ? {
            fields: syntax.syntax.fields,
            referencedTypes: syntax.syntax.referencedTypes,
            ...(input.include_example ? { example: syntax.syntax.example } : {}),
          }
        : null,
      errors: result.errors,
      warnings: result.warnings,
      ...(result.suggestions ? { suggestions: result.suggestions } : {}),
    };
  }
  let decoded: { name: string; data: Record<string, unknown> } | null = null;
  let decodeError: string | null = null;
  try {
    const parsed = deserializePacket({
      version,
      state: input.state,
      direction: input.direction,
      raw: result.raw,
    });
    decoded = { name: parsed.name, data: toJsonSafe(parsed.data) as Record<string, unknown> };
  } catch (error) {
    decodeError = error instanceof Error ? error.message : String(error);
  }
  return {
    valid: true,
    sendable: result.sendable,
    version,
    state: result.state,
    direction: result.direction,
    name: result.name,
    packetId: result.packetId,
    normalizedData: toJsonSafe(result.data),
    rawBytes: result.raw.length,
    rawHex: result.raw.toString("hex"),
    decoded,
    ...(decodeError ? { decodeError } : {}),
    fieldMap: buildPacketFieldMap({
      version,
      state: input.state,
      direction: input.direction,
      raw: result.raw,
    }),
    fields: syntax.ok ? syntax.syntax.fields : [],
    schema: syntax.ok
      ? {
          fields: syntax.syntax.fields,
          referencedTypes: syntax.syntax.referencedTypes,
          ...(input.include_example ? { example: syntax.syntax.example } : {}),
        }
      : null,
    warnings: result.warnings,
    errors: [],
  };
}

function packetVersionField() {
  return z
    .string()
    .min(1)
    .optional()
    .describe(
      "Optional Minecraft version label from get_catalog (defaults to the active session version, then the saved proxy version).",
    );
}

const chatFilterFields = {
  channel: z
    .enum(["chat", "system", "game_info"])
    .optional()
    .describe("Optional chat channel filter."),
  sender: z
    .string()
    .min(1)
    .max(32)
    .optional()
    .describe("Optional sender name substring or wildcard."),
  contains: z
    .string()
    .min(1)
    .max(300)
    .optional()
    .describe("Optional substring searched in rendered chat text and MOTD."),
  regex: z
    .string()
    .min(1)
    .max(500)
    .optional()
    .describe("Optional regular expression tested against rendered chat text and MOTD."),
  case_sensitive: z
    .boolean()
    .default(false)
    .describe("Make contains and regex matching case-sensitive (default false)."),
};

export function registerSessionInspectionTools(server: McpServer, backend: AppService): void {
  registerJsonTool(
    server,
    "get_position",
    {
      title: "Get the active player's position and rotation",
      description:
        "Return the active Mineflayer bot or proxied Minecraft session player's exact position, velocity, yaw/pitch (radians and degrees), on-ground state, dimension, eye position, block and chunk coordinates, and facing direction. Reads the live session state; does not move the player.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      try {
        return await backend.getActiveSessionService().getPosition();
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_window",
    {
      title: "Get the currently open window or menu",
      description:
        "Return the active bot or proxied session player's currently open container/inventory window: window id, type, title, every slot item with slot index, container/inventory/hotbar ranges, and the cursor item. Returns open: false and window: null when no container is open. Use click_slot to interact and close_window to close it.",
      inputSchema: z.object({
        include_empty: z
          .boolean()
          .default(true)
          .describe(
            "Keep null entries in window.slots so array indexes match slot indexes (default true).",
          ),
        item: z
          .string()
          .min(1)
          .max(120)
          .optional()
          .describe(
            "Optional item name/display-name filter; matching items are also returned in matches.",
          ),
        authoritative: z
          .boolean()
          .default(false)
          .describe(
            "Return the last packet-derived server-authoritative window snapshot and mark optimistic live predictions instead of trusting the optimistic live window (default false).",
          ),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ include_empty, item, authoritative }) => {
      try {
        return await backend.getActiveSessionService().getWindow({
          includeEmpty: include_empty,
          ...(item !== undefined ? { item } : {}),
          authoritative,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_inventory",
    {
      title: "Get the active player's inventory",
      description:
        "Return the active bot or proxied session player's full inventory: selected hotbar slot, held item, cursor item, armor slots, offhand, all indexed slots, main inventory, nine hotbar slots, and inventory ranges. When a container window is open, the player section is merged from the authoritative open-window snapshot and each item includes inventorySlot and windowSlot indices where applicable, with playerSlots/windowPlayerSlots mappings. Use the optional item filter to list matching stacks in matches.",
      inputSchema: z.object({
        include_empty: z
          .boolean()
          .default(true)
          .describe("Keep null entries in slot arrays so indexes stay aligned (default true)."),
        item: z
          .string()
          .min(1)
          .max(120)
          .optional()
          .describe(
            "Optional item name/display-name filter; matching items are also returned in matches.",
          ),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ include_empty, item }) => {
      try {
        return await backend.getActiveSessionService().getInventory({
          includeEmpty: include_empty,
          ...(item !== undefined ? { item } : {}),
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_player_inventory",
    {
      title: "Get the active player's inventory with window slots",
      description:
        "Return the active bot or proxied session player's full inventory, merged with the open container window's player section when a window is open. Each item carries inventorySlot and windowSlot indices where applicable; playerSlots and windowPlayerSlots map the two numbering spaces. openWindowId, mergedFromWindow, and stateId identify the source window. Use the optional item filter to list matching stacks in matches.",
      inputSchema: z.object({
        include_empty: z
          .boolean()
          .default(true)
          .describe("Keep null entries in slot arrays so indexes stay aligned (default true)."),
        item: z
          .string()
          .min(1)
          .max(120)
          .optional()
          .describe(
            "Optional item name/display-name filter; matching items are also returned in matches.",
          ),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ include_empty, item }) => {
      try {
        return await backend.getActiveSessionService().getPlayerInventory({
          includeEmpty: include_empty,
          ...(item !== undefined ? { item } : {}),
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "describe_window",
    {
      title: "Describe the open window semantically",
      description:
        "Return a semantic summary of the open container window: container, player, and hotbar slot ranges, containerItems/playerItems with flattened lore text, custom names, customData/PDC and flattened keys, cursor item, and the authoritative stateId.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      try {
        return await backend.getActiveSessionService().describeWindow();
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "find_in_window",
    {
      title: "Search the open window",
      description:
        "Search the open window's container and/or player slots by item name, flattened lore substring, PDC/custom_data key or value, or general text query. Returns matching slots with region, windowSlot and inventorySlot where applicable, item metadata, and match reasons.",
      inputSchema: z.object({
        query: z.string().min(1).max(300).optional().describe("General text across item fields."),
        name: z.string().min(1).max(120).optional().describe("Item name/display/custom name."),
        lore: z.string().min(1).max(300).optional().describe("Flattened lore substring."),
        pdc_key: z.string().min(1).max(200).optional().describe("PDC/custom_data key substring."),
        pdc_value: z.string().min(1).max(300).optional().describe("PDC/custom_data value text."),
        region: z.enum(["all", "container", "player"]).default("all").describe("Slot region."),
        limit: z.number().int().min(1).max(200).default(25).describe("Maximum matches."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getActiveSessionService().findInWindow({
          ...(args.query !== undefined ? { query: args.query } : {}),
          ...(args.name !== undefined ? { name: args.name } : {}),
          ...(args.lore !== undefined ? { lore: args.lore } : {}),
          ...(args.pdc_key !== undefined ? { pdcKey: args.pdc_key } : {}),
          ...(args.pdc_value !== undefined ? { pdcValue: args.pdc_value } : {}),
          region: args.region,
          limit: args.limit,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_dialog",
    {
      title: "Inspect the current or most recent dialog",
      description:
        "Return the active or most recent dialog: title, body, inputs with keys/types/labels/initial values, action buttons with labels, action IDs and payloads, exit action, and raw simplified NBT. Use submit_dialog to click an action with typed inputs.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      try {
        return await backend.getActiveSessionService().getDialog();
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_window_history",
    {
      title: "Get recent server-authoritative window snapshots",
      description:
        "Return recent packet-derived server-authoritative window snapshots with snapshotId, sequence, timestamp, windowId, stateId, title, full slots plus containerItems/playerItems, and cursorItem. Defaults to the current container window id (or all windows if none is open); use window_id=0 for the player inventory. Snapshots are retained independently of packet journal eviction.",
      inputSchema: z.object({
        window_id: z.number().int().min(0).max(255).optional().describe("Filter to one window id."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .default(20)
          .describe("Maximum snapshots (default 20)."),
        order: z
          .enum(["oldest", "newest"])
          .default("oldest")
          .describe("Snapshot order (default oldest→newest so .at(-1) is latest)."),
        since_ms: z.number().int().min(0).optional().describe("Only snapshots at/after this time."),
        include_items: z
          .boolean()
          .default(true)
          .describe("Keep aligned slots arrays and container/player item lists (default true)."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => {
      try {
        return backend.getActiveSessionService().getWindowHistory({
          ...(args.window_id !== undefined ? { windowId: args.window_id } : {}),
          limit: args.limit,
          order: args.order,
          ...(args.since_ms !== undefined ? { sinceMs: args.since_ms } : {}),
          includeItems: args.include_items,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "diff_window",
    {
      title: "Diff two authoritative window snapshots",
      description:
        "Diff two packet-derived window snapshots selected by snapshotId or packet sequence (or the oldest vs newest snapshot for a window). Reports stateId advancement, title/type/open/cursor changes, and added/removed/changed container and player slots with before/after items and a compact summary.",
      inputSchema: z.object({
        from_snapshot_id: z.number().int().min(1).optional().describe("Older snapshotId."),
        to_snapshot_id: z.number().int().min(1).optional().describe("Newer snapshotId."),
        from_sequence: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Packet sequence for the older snapshot."),
        to_sequence: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Packet sequence for the newer snapshot."),
        window_id: z
          .number()
          .int()
          .min(0)
          .max(255)
          .optional()
          .describe("Window id used when defaulting to oldest vs newest snapshot."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => {
      try {
        return backend.getActiveSessionService().diffWindow({
          ...(args.from_snapshot_id !== undefined ? { fromSnapshotId: args.from_snapshot_id } : {}),
          ...(args.to_snapshot_id !== undefined ? { toSnapshotId: args.to_snapshot_id } : {}),
          ...(args.from_sequence !== undefined ? { fromSequence: args.from_sequence } : {}),
          ...(args.to_sequence !== undefined ? { toSequence: args.to_sequence } : {}),
          ...(args.window_id !== undefined ? { windowId: args.window_id } : {}),
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "snapshot_window",
    {
      title: "Snapshot window, inventory, cursor, and scoreboard state",
      description:
        "Store a named snapshot of the open window, merged player inventory, cursor item, and full scoreboard. Call snapshot_window before and after an action, then diff_snapshot to inspect slot, cursor, or scoreboard changes. Returns a snapshotId.",
      inputSchema: z.object({
        label: z.string().max(120).optional().describe("Optional snapshot label."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ label }) => {
      try {
        return await backend
          .getActiveSessionService()
          .snapshotWindow({ ...(label !== undefined ? { label } : {}) });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "diff_snapshot",
    {
      title: "Diff two snapshot_window snapshots",
      description:
        "Diff two snapshots taken with snapshot_window (defaults to the previous vs latest snapshot). Reports window slot changes, inventory slot changes with inventorySlot/windowSlot mapping, cursor changes, scoreboard changes, and a summary.",
      inputSchema: z.object({
        from_id: z.number().int().min(1).optional().describe("Older snapshot id."),
        to_id: z.number().int().min(1).optional().describe("Newer snapshot id."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => {
      try {
        return backend.getActiveSessionService().diffSnapshot({
          ...(args.from_id !== undefined ? { fromId: args.from_id } : {}),
          ...(args.to_id !== undefined ? { toId: args.to_id } : {}),
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_scoreboard",
    {
      title: "Get the active session scoreboards",
      description:
        "Return the active bot or proxied session player's sidebar, player-list, and below-name scoreboards with titles, MOTD formatting, raw line names, display names, and numeric values, plus which positions are currently present. Use wait_for_scoreboard to block until a scoreboard or line matches.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      try {
        return await backend.getActiveSessionService().getScoreboard();
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_chat",
    {
      title: "Get chat, action bar, and title state",
      description:
        "Return the active bot or proxied session player's chat history (up to the tracker's 100-message limit) with filters for id, channel, sender, text, and regex, plus the current action bar and active title/subtitle. Messages include rendered text and MOTD formatting. Use wait_for_chat to wait for a new matching message.",
      inputSchema: z.object({
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(30)
          .describe("Maximum matching messages to return, newest last (default 30)."),
        after_id: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Only include messages whose id is greater than this value."),
        ...chatFilterFields,
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ limit, after_id, channel, sender, contains, regex, case_sensitive }) => {
      try {
        return await backend.getActiveSessionService().getChat({
          limit,
          ...(after_id !== undefined ? { afterId: after_id } : {}),
          ...(channel !== undefined ? { channel } : {}),
          ...(sender !== undefined ? { sender } : {}),
          ...(contains !== undefined ? { contains } : {}),
          ...(regex !== undefined ? { regex } : {}),
          caseSensitive: case_sensitive,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_tab_list",
    {
      title: "Get the tab list",
      description:
        "Return the active bot or proxied session player's tab list header, footer, and tracked players with ping and gamemode metadata.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      try {
        return await backend.getActiveSessionService().getTabList();
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_entities",
    {
      title: "List tracked nearby entities",
      description:
        "List entities tracked in the active bot or proxied session's packet-derived world, sorted by distance from the player, with id, name, type, category, username, nametag, invisibility, distance, and position. Filter by distance, category, name, or username. Use the entity id with get_entity, follow, attack_entity, or interact_entity, or inspect why a server entity is missing or duplicated.",
      inputSchema: z.object({
        max_distance: z
          .number()
          .min(0)
          .max(512)
          .default(32)
          .describe("Maximum distance in blocks from the player (default 32)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .default(50)
          .describe("Maximum entities to return (default 50)."),
        category: z
          .string()
          .min(1)
          .max(64)
          .optional()
          .describe(
            "Optional entity category substring/wildcard (player, living, vehicle, physics, display, falling_block, decoration, marker, other).",
          ),
        name: z
          .string()
          .min(1)
          .max(120)
          .optional()
          .describe("Optional name/display-name/nametag substring or wildcard."),
        username: z
          .string()
          .min(1)
          .max(32)
          .optional()
          .describe("Optional player username substring or wildcard."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ max_distance, limit, category, name, username }) => {
      try {
        return await backend.getActiveSessionService().getEntities({
          maxDistance: max_distance,
          limit,
          ...(category !== undefined ? { category } : {}),
          ...(name !== undefined ? { name } : {}),
          ...(username !== undefined ? { username } : {}),
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_entity",
    {
      title: "Get detailed entity state",
      description:
        "Return one tracked entity by id for the active bot or proxied session: the get_entities summary plus uuid, velocity, rotation, height/width/eye height, on-ground state, health when tracked, equipment, and sanitized entity metadata. Returns found: false and entity: null when no entity with that id is tracked. Useful for debugging entity sync, display entities, equipment, and metadata.",
      inputSchema: z.object({
        entity_id: z.number().int().describe("Tracked entity id from get_entities or get_state."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ entity_id }) => {
      try {
        return await backend.getActiveSessionService().getEntity(entity_id);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_block",
    {
      title: "Get a block in the packet-derived world",
      description:
        "Return the block at integer world coordinates x, y, z for the active bot or proxied session: name, display name, type, state ID, hardness, diggable/solid/transparent/liquid flags, bounding box, block-state properties, position, and distance from the player. Returns loaded: false and block: null when that chunk is not loaded.",
      inputSchema: z.object(blockCoordinates),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ x, y, z }) => {
      try {
        return await backend.getActiveSessionService().getBlock({ x, y, z });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "find_blocks",
    {
      title: "Find nearby blocks",
      description:
        "Search the active bot or proxied session's packet-derived world around the player for matching blocks, sorted by distance. Filter by block name or display name substring/wildcard; omit name to find any non-air block. Returns block snapshots with coordinates and distance. Works for both bots and proxied sessions.",
      inputSchema: z.object({
        name: z
          .string()
          .min(1)
          .max(120)
          .optional()
          .describe(
            "Optional block name or display-name substring/wildcard (for example chest, diamond_ore, oak_*). Omit to match any non-air block.",
          ),
        max_distance: z
          .number()
          .min(1)
          .max(64)
          .default(16)
          .describe("Maximum distance in blocks from the player (default 16, max 64)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(20)
          .describe("Maximum blocks to return, nearest first (default 20)."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ name, max_distance, limit }) => {
      try {
        return await backend.getActiveSessionService().findBlocks({
          ...(name !== undefined ? { name } : {}),
          maxDistance: max_distance,
          limit,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_syntax_packet",
    {
      title: "Get packet field syntax for a Minecraft version",
      description:
        "Return the decoded-field syntax for one packet in a Minecraft version, protocol state, and direction: packet id, ordered fields with presence (required/optional/conditional), readable type text, full normalized schema tree (container, mapper values, switches, arrays, options, bitfields, buffers), referenced type definitions, and a placeholder example object. Defaults version to the active session's version (or the saved proxy version when idle), state to play, and direction to outgoing (serverbound). Use this before send_packet, send_packet_sequence, or validate_packet to build valid decoded data; send_packet and send_packet_sequence validate against this schema and reject invalid syntax, validate_packet reports issues without sending, and send_unsafe_packet bypasses validation.",
      inputSchema: z.object({
        name: z
          .string()
          .min(1)
          .max(120)
          .describe(
            "Packet name (for example use_item, client_command, block_place, or system_chat).",
          ),
        version: packetVersionField(),
        state: protocolStateSchema
          .default("play")
          .describe("Protocol state to read syntax from (default play)."),
        direction: packetDirectionSchema
          .default("outgoing")
          .describe(
            "Packet direction: outgoing is serverbound/client-to-server, incoming is clientbound (default outgoing).",
          ),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ name, version, state, direction }) => {
      let result: ReturnType<typeof getPacketSyntax>;
      try {
        result = getPacketSyntax({
          version: resolvePacketVersion(backend, version),
          state,
          direction,
          name,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
      if (!result.ok) {
        throw new CheeseToolError({
          code: result.error.code,
          title: "Packet syntax unavailable",
          message: result.error.message,
          ...(result.error.hint ? { hint: result.error.hint } : {}),
          ...(result.error.suggestions?.length
            ? { context: JSON.stringify({ suggestions: result.error.suggestions }) }
            : {}),
        });
      }
      return result.syntax;
    },
  );

  registerJsonTool(
    server,
    "search_syntax_packets",
    {
      title: "Search packet syntax across a Minecraft version",
      description:
        "Search packet definitions across one Minecraft version by packet name, field name, field type, inline enum/mapper value, protocol state, or direction. Text filters (query, field, type, enum_value) are case-insensitive substrings or * / ? globs; multiple text filters are ANDed. state and direction narrow the search; omit all filters to list packets for the version. Works while idle; version defaults to the active session version (or saved proxy version). Each hit includes packet name, state, direction, packet id, field count, and matched packet name/fields/types/enum values. Searches top-level and inline nested fields; named referenced types are not expanded (use get_syntax_packet for full schema details).",
      inputSchema: z.object({
        version: packetVersionField(),
        query: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe(
            "General case-insensitive text or glob matched against the packet name, field names/types, schema kinds, and inline enum values.",
          ),
        field: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe("Match field names or paths (for example hand, actionId, changedSlots.item)."),
        type: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe(
            "Match field types, type tokens, or schema kinds (for example vec2f, varint, bytes, mapper, array, switch).",
          ),
        enum_value: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe(
            "Match inline enum/mapper keys or values (for example perform_respawn, main_hand, or 0=off_hand).",
          ),
        state: protocolStateSchema
          .optional()
          .describe("Optional protocol state filter (omit to search all states)."),
        direction: packetDirectionSchema
          .optional()
          .describe("Optional direction filter (omit to search both outgoing and incoming)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .default(50)
          .describe("Maximum packets to return (default 50, max 200)."),
        offset: z
          .number()
          .int()
          .min(0)
          .default(0)
          .describe("Number of matching packets to skip (default 0)."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ version, query, field, type, enum_value, state, direction, limit, offset }) => {
      let result: ReturnType<typeof searchPacketSyntax>;
      try {
        result = searchPacketSyntax({
          version: resolvePacketVersion(backend, version),
          ...(query !== undefined ? { query } : {}),
          ...(field !== undefined ? { field } : {}),
          ...(type !== undefined ? { type } : {}),
          ...(enum_value !== undefined ? { enumValue: enum_value } : {}),
          ...(state !== undefined ? { state } : {}),
          ...(direction !== undefined ? { direction } : {}),
          limit,
          offset,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
      if (!result.ok) {
        throw new CheeseToolError({
          code: result.error.code,
          title: "Packet syntax search unavailable",
          message: result.error.message,
          ...(result.error.hint ? { hint: result.error.hint } : {}),
        });
      }
      return result.result;
    },
  );

  registerJsonTool(
    server,
    "validate_packet",
    {
      title: "Validate packet fields without sending",
      description:
        "Dry-run validation and normalization for one packet in a Minecraft version, protocol state, and direction without touching any live session or server. Uses the same schema checks as send_packet (required/conditional fields, mappers/enums, bitfields, arrays, buffers, 64-bit integers, dry-run encode) and works while idle. Returns valid, sendable (true only for play outgoing), version, state, direction, name, packetId, normalizedData on success, rawBytes, optional rawHex, errors, warnings, and suggestions. Invalid packet names/fields return valid: false with details instead of an MCP error. Call this before send_packet or send_packet_sequence; send_unsafe_packet bypasses validation.",
      inputSchema: z.object({
        name: z
          .string()
          .min(1)
          .max(120)
          .describe("Packet name (for example use_item, client_command, or system_chat)."),
        data: z
          .record(z.string(), z.unknown())
          .default({})
          .describe("Decoded packet fields matching get_syntax_packet for the selected version."),
        version: packetVersionField(),
        state: protocolStateSchema
          .default("play")
          .describe("Protocol state to validate in (default play)."),
        direction: packetDirectionSchema
          .default("outgoing")
          .describe(
            "Packet direction: outgoing is serverbound/client-to-server, incoming is clientbound (default outgoing).",
          ),
        include_raw_hex: z
          .boolean()
          .default(false)
          .describe("Include encoded rawHex for valid packets (default false)."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ name, data, version, state, direction, include_raw_hex }) => {
      try {
        const result = validateAndEncodePacket({
          version: resolvePacketVersion(backend, version),
          state,
          direction,
          name,
          data,
        });
        return {
          valid: result.ok,
          sendable: result.sendable,
          version: result.version,
          state: result.state,
          direction: result.direction,
          name: result.name,
          packetId: result.packetId,
          normalizedData: result.ok ? toJsonSafe(result.data) : null,
          ...(result.ok && result.raw
            ? {
                rawBytes: result.raw.length,
                ...(include_raw_hex ? { rawHex: result.raw.toString("hex") } : {}),
              }
            : {}),
          errors: result.errors,
          warnings: result.warnings,
          ...(result.suggestions ? { suggestions: result.suggestions } : {}),
        };
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  const previewSchema = z.object({
    name: z.string().min(1).max(120).describe("Packet name to preview."),
    data: z
      .record(z.string(), z.unknown())
      .default({})
      .describe("Decoded fields matching get_syntax_packet."),
    version: z
      .string()
      .min(1)
      .optional()
      .describe("Minecraft version (default active session version or saved proxy version)."),
    state: protocolStateSchema.default("play").describe("Protocol state (default play)."),
    direction: packetDirectionSchema
      .default("outgoing")
      .describe("outgoing serverbound or incoming clientbound (default outgoing)."),
    include_example: z.boolean().default(false).describe("Include the schema example object."),
  });
  registerJsonTool(
    server,
    "preview_packet",
    {
      title: "Preview a packet on the wire without sending",
      description:
        "Validate and normalize decoded packet fields, encode the packet to raw packet-id+body hex, decode the exact bytes back with the version codec, and return both decoded data and the field-to-byte map plus schema fields and mappings. Never sends anything to a live session or server; useful for checking nested or optional fields before send_packet.",
      inputSchema: previewSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => {
      try {
        return previewPacket(backend, args);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "compare_packet_syntax",
    {
      title: "Compare packet syntax between Minecraft versions",
      description:
        "Compare one packet's decoded-field schema between two Minecraft versions for a protocol state and direction. from_version defaults to the active session version (or saved proxy version when idle); to_version is required. Reports status (added, removed, unchanged, changed), same, packet-id difference, fields added/removed/renamed/changed and order changes, enum/numeric mapper mapping deltas, referenced type additions/removals/changes, and placeholder examples for both versions. Renames are detected by identical field schemas at the same index or a unique identical-schema match. Works while idle with explicit versions.",
      inputSchema: z.object({
        name: z
          .string()
          .min(1)
          .max(120)
          .describe("Packet name (for example use_item, client_command, or window_click)."),
        to_version: z
          .string()
          .min(1)
          .describe("Target Minecraft version label from get_catalog to compare to."),
        from_version: packetVersionField(),
        state: protocolStateSchema
          .default("play")
          .describe("Protocol state to compare in (default play)."),
        direction: packetDirectionSchema
          .default("outgoing")
          .describe(
            "Packet direction: outgoing is serverbound/client-to-server, incoming is clientbound (default outgoing).",
          ),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ name, from_version, to_version, state, direction }) => {
      let result: ReturnType<typeof comparePacketSyntax>;
      try {
        result = comparePacketSyntax({
          fromVersion: resolvePacketVersion(backend, from_version),
          toVersion: to_version,
          state,
          direction,
          name,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
      if (!result.ok) {
        throw new CheeseToolError({
          code: result.error.code,
          title: "Packet syntax comparison unavailable",
          message: result.error.message,
          ...(result.error.hint ? { hint: result.error.hint } : {}),
          ...(result.error.suggestions?.length
            ? { context: JSON.stringify({ suggestions: result.error.suggestions }) }
            : {}),
        });
      }
      return result.comparison;
    },
  );

  registerJsonTool(
    server,
    "get_session_packets",
    {
      title: "List recent live session packets",
      description:
        "Return packets from the active bot or proxied session's live packet journal (both directions, all protocol states, including login/configuration and bot traffic not present in the proxy capture). Newest or oldest first, with optional direction/state/name/payload filters, include_data, and include_raw_hex (raw packet payload hex; rawBytes is included whenever raw bytes are available). Use after_sequence with latestSequence from a previous response to poll incrementally, or since_ms for packets at or after a Unix epoch millisecond timestamp. Use clear_session_packets to reset the journal, wait_for_packet to block for a future packet, and the proxy capture list_packets/get_packet tools for capture ids, search, and export.",
      inputSchema: z.object({
        ...packetFilterFields,
        order: z.enum(["newest", "oldest"]).default("newest"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .default(50)
          .describe("Maximum packets to return (default 50)."),
        include_data: z
          .boolean()
          .default(true)
          .describe("Include sanitized decoded packet data (default true)."),
        include_raw_hex: z
          .boolean()
          .default(false)
          .describe(
            "Include raw packet payload hex in rawHex (default false; rawBytes is included whenever raw bytes are available).",
          ),
        after_sequence: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(
            "Only include packets with sequence greater than this value; pass latestSequence from a previous response to poll incrementally.",
          ),
        since_ms: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(
            "Only include packets with timestamp at or after this Unix epoch millisecond timestamp.",
          ),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => {
      try {
        return backend.getActiveSessionService().getSessionPackets({
          ...(args.direction !== undefined ? { direction: args.direction } : {}),
          ...(args.state !== undefined ? { state: args.state } : {}),
          ...(args.name !== undefined ? { name: args.name } : {}),
          ...(args.contains !== undefined ? { contains: args.contains } : {}),
          ...(args.regex !== undefined ? { regex: args.regex } : {}),
          caseSensitive: args.case_sensitive,
          order: args.order,
          limit: args.limit,
          includeData: args.include_data,
          includeRawHex: args.include_raw_hex,
          ...(args.after_sequence !== undefined ? { afterSequence: args.after_sequence } : {}),
          ...(args.since_ms !== undefined ? { sinceMs: args.since_ms } : {}),
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "clear_session_packets",
    {
      title: "Clear the live session packet journal",
      description:
        "Clear the stored packets for the active bot or proxied session from the shared live packet journal. This only resets the in-memory debugging journal (most recent 2,000 events); it does not clear the proxy capture, change the live session, or cancel pending packet waits. Returns source, the number of cleared events, and latestSequence (sequence numbers continue increasing so old cursors stay valid).",
      inputSchema: z.object({}),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    () => {
      try {
        return backend.getActiveSessionService().clearSessionPackets();
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "start_capture",
    {
      title: "Start a scoped session packet capture",
      description:
        "Start recording active bot or proxy session packets into an independent capture buffer that is not evicted by the general session packet journal. Filter by packet name/pattern(s), directions, protocol states, source, and payload contains/regex. Each captured event includes a concise protocol summary and window/state identifiers when present. Returns a captureId for get_capture/stop_capture.",
      inputSchema: z.object({
        label: z.string().max(120).optional().describe("Optional capture label."),
        name: z.string().min(1).max(120).optional().describe("Packet name substring/wildcard."),
        names: z
          .array(z.string().min(1).max(120))
          .max(40)
          .optional()
          .describe("Multiple packet name patterns; any may match."),
        direction: z.enum(["incoming", "outgoing"]).optional().describe("Single direction filter."),
        directions: z
          .array(z.enum(["incoming", "outgoing"]))
          .optional()
          .describe("Multiple direction filters."),
        state: protocolStateSchema.optional().describe("Single protocol state filter."),
        states: z
          .array(protocolStateSchema)
          .optional()
          .describe("Multiple protocol state filters."),
        contains: z
          .string()
          .min(1)
          .max(300)
          .optional()
          .describe("Substring in decoded packet JSON."),
        regex: z.string().min(1).max(500).optional().describe("Regex in decoded packet JSON."),
        case_sensitive: z.boolean().default(false).describe("Case-sensitive contains/regex."),
        source: z.enum(["bot", "session"]).optional().describe("Session source to capture."),
        max_events: z
          .number()
          .int()
          .min(1)
          .max(20_000)
          .default(2000)
          .describe("Maximum retained events in this capture (default 2000)."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      try {
        return backend.getActiveSessionService().startCapture({
          ...(args.label !== undefined ? { label: args.label } : {}),
          ...(args.name !== undefined ? { name: args.name } : {}),
          ...(args.names !== undefined ? { names: args.names } : {}),
          ...(args.direction !== undefined ? { direction: args.direction } : {}),
          ...(args.directions !== undefined ? { directions: args.directions } : {}),
          ...(args.state !== undefined ? { state: args.state } : {}),
          ...(args.states !== undefined ? { states: args.states } : {}),
          ...(args.contains !== undefined ? { contains: args.contains } : {}),
          ...(args.regex !== undefined ? { regex: args.regex } : {}),
          caseSensitive: args.case_sensitive,
          ...(args.source !== undefined ? { source: args.source } : {}),
          maxEvents: args.max_events,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "stop_capture",
    {
      title: "Stop a scoped session packet capture",
      description:
        "Stop an active scoped capture (defaults to the newest active capture) and return its metadata plus captured events with summaries and decoded data. The stopped capture remains readable with get_capture.",
      inputSchema: z.object({
        capture_id: z
          .string()
          .min(1)
          .max(120)
          .optional()
          .describe("Capture id from start_capture."),
      }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    ({ capture_id }) => {
      try {
        return backend.getActiveSessionService().stopCapture(capture_id);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_capture",
    {
      title: "Read a scoped session packet capture",
      description:
        "Return a started or stopped scoped capture with concise per-packet summaries and optional decoded data/raw hex. Supports since_sequence, name/names, direction, limit, and order filters. Independent of the bounded general session journal.",
      inputSchema: z.object({
        capture_id: z
          .string()
          .min(1)
          .max(120)
          .optional()
          .describe("Capture id (defaults to newest)."),
        since_sequence: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Only events after this sequence."),
        name: z.string().min(1).max(120).optional().describe("Packet name pattern filter."),
        names: z
          .array(z.string().min(1).max(120))
          .max(40)
          .optional()
          .describe("Packet name patterns."),
        direction: z.enum(["incoming", "outgoing"]).optional().describe("Direction filter."),
        limit: z.number().int().min(1).max(2000).default(500).describe("Maximum events."),
        order: z.enum(["oldest", "newest"]).default("oldest").describe("Event order."),
        include_data: z.boolean().default(true).describe("Include decoded packet data."),
        include_raw_hex: z.boolean().default(false).describe("Include raw packet payload hex."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => {
      try {
        return backend.getActiveSessionService().getCapture(args.capture_id, {
          ...(args.since_sequence !== undefined ? { sinceSequence: args.since_sequence } : {}),
          ...(args.name !== undefined ? { name: args.name } : {}),
          ...(args.names !== undefined ? { names: args.names } : {}),
          ...(args.direction !== undefined ? { direction: args.direction } : {}),
          limit: args.limit,
          order: args.order,
          includeData: args.include_data,
          includeRawHex: args.include_raw_hex,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_window_events",
    {
      title: "Get the compact session event timeline",
      description:
        "Return an ordered compact timeline of window, slot, cursor, dialog, chat, and scoreboard events retained independently of journal eviction: outgoing window_click/custom_click_action and incoming open_window, window_items, set_slot, set_cursor_item, close_window, show_dialog/clear_dialog, chat, and scoreboard packets. Each event has name, direction, category, summary, windowId, and stateId; filter by sequence/time/window/names/categories.",
      inputSchema: z.object({
        ...windowFilterSchema,
        names: z.array(z.string().min(1).max(120)).max(40).optional().describe("Packet names."),
        categories: z
          .array(z.enum(["click", "window", "slot", "cursor", "dialog", "chat", "other"]))
          .optional()
          .describe("Event categories."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => {
      try {
        return backend.getActiveSessionService().getWindowEvents({
          ...(args.since_sequence !== undefined ? { sinceSequence: args.since_sequence } : {}),
          ...(args.since_ms !== undefined ? { sinceMs: args.since_ms } : {}),
          ...(args.window_id !== undefined ? { windowId: args.window_id } : {}),
          ...(args.names !== undefined ? { names: args.names } : {}),
          ...(args.categories !== undefined ? { categories: args.categories } : {}),
          limit: args.limit,
          order: args.order,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "get_action_timeline",
    {
      title: "Get actions with correlated server responses",
      description:
        "Return the compact session event timeline plus grouped click/dialog actions: each outgoing window_click or custom_click_action is paired with the incoming window/slot/cursor/dialog/chat responses that followed it. Shows stateId changes, absent replies, chat responses, and resync behavior.",
      inputSchema: z.object({
        ...windowFilterSchema,
        names: z.array(z.string().min(1).max(120)).max(40).optional().describe("Packet names."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => {
      try {
        return backend.getActiveSessionService().getActionTimeline({
          ...(args.since_sequence !== undefined ? { sinceSequence: args.since_sequence } : {}),
          ...(args.since_ms !== undefined ? { sinceMs: args.since_ms } : {}),
          ...(args.window_id !== undefined ? { windowId: args.window_id } : {}),
          ...(args.names !== undefined ? { names: args.names } : {}),
          limit: args.limit,
          order: args.order,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "wait_for_packet",
    {
      title: "Wait for a live packet",
      description:
        "Wait until the active bot or proxied session sees one or more packets matching direction, state, name, and payload filters, or until timeout_ms elapses. Works for bot and proxy traffic in all states. Set lookback_ms to also match packets already in the live journal, include_data to return decoded JSON, and include_raw_hex to add raw packet payload hex (with rawBytes whenever available). Timeouts return found: false / timedOut: true instead of an error; a session ending resolves with found: false / cancelled: true. Use get_session_packets for recent traffic and the proxy capture tools for capture ids.",
      inputSchema: z.object({
        ...packetFilterFields,
        timeout_ms: timeoutField,
        count: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(1)
          .describe("Number of matching packets to collect before returning (default 1)."),
        lookback_ms: z
          .number()
          .int()
          .min(0)
          .max(60_000)
          .default(0)
          .describe(
            "Also check packets from this many milliseconds before the call (default 0 = future packets only).",
          ),
        include_data: z
          .boolean()
          .default(true)
          .describe("Include sanitized decoded packet data (default true)."),
        include_raw_hex: z
          .boolean()
          .default(false)
          .describe(
            "Include raw packet payload hex in rawHex (default false; rawBytes is included whenever raw bytes are available).",
          ),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getActiveSessionService().waitForPacket({
          ...(args.direction !== undefined ? { direction: args.direction } : {}),
          ...(args.state !== undefined ? { state: args.state } : {}),
          ...(args.name !== undefined ? { name: args.name } : {}),
          ...(args.contains !== undefined ? { contains: args.contains } : {}),
          ...(args.regex !== undefined ? { regex: args.regex } : {}),
          caseSensitive: args.case_sensitive,
          timeoutMs: args.timeout_ms,
          count: args.count,
          lookbackMs: args.lookback_ms,
          includeData: args.include_data,
          includeRawHex: args.include_raw_hex,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "wait_for_chat",
    {
      title: "Wait for matching chat",
      description:
        "Wait until a new chat/system message matching the optional channel, sender, text, or regex filters arrives in the active bot or proxied session, or timeout_ms elapses. By default only messages arriving after the call match; set include_existing true or after_id to match current history too. Timeouts return found: false / timedOut: true; a session ending resolves with found: false / cancelled: true.",
      inputSchema: z.object({
        ...chatFilterFields,
        timeout_ms: timeoutField,
        count: z
          .number()
          .int()
          .min(1)
          .max(20)
          .default(1)
          .describe("Number of matching messages to wait for (default 1)."),
        include_existing: z
          .boolean()
          .default(false)
          .describe("Allow messages already in history to satisfy the wait (default false)."),
        after_id: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Only match messages with id greater than this value."),
        negative: z
          .boolean()
          .default(false)
          .describe(
            "Negative wait: wait for the timeout with no matching new message. Returns found:true/quiet:true when no match appeared, or found:false/messages when one did (default false).",
          ),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getActiveSessionService().waitForChat({
          ...(args.channel !== undefined ? { channel: args.channel } : {}),
          ...(args.sender !== undefined ? { sender: args.sender } : {}),
          ...(args.contains !== undefined ? { contains: args.contains } : {}),
          ...(args.regex !== undefined ? { regex: args.regex } : {}),
          caseSensitive: args.case_sensitive,
          timeoutMs: args.timeout_ms,
          count: args.count,
          includeExisting: args.include_existing,
          ...(args.after_id !== undefined ? { afterId: args.after_id } : {}),
          negative: args.negative,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "wait_for_chat_regex",
    {
      title: "Wait for chat matching or avoiding a regular expression",
      description:
        "Wait for a new chat/system message matching a regex with optional channel/sender/count filters. With negative:true, wait for the full timeout and return found:true/quiet:true only if no matching message arrives, or found:false with the matching messages if one does. Useful for verifying that a particular response or error does not arrive.",
      inputSchema: z.object({
        pattern: z
          .string()
          .min(1)
          .max(500)
          .describe("Regular expression tested against rendered text."),
        negative: z
          .boolean()
          .default(false)
          .describe("Wait for quiet absence of matching messages instead of matching one."),
        channel: z
          .enum(["chat", "system", "game_info"])
          .optional()
          .describe("Optional chat channel filter."),
        sender: z
          .string()
          .min(1)
          .max(32)
          .optional()
          .describe("Optional sender substring/wildcard."),
        case_sensitive: z
          .boolean()
          .default(false)
          .describe("Case-sensitive regex (default false)."),
        timeout_ms: z
          .number()
          .int()
          .min(50)
          .max(120_000)
          .default(3000)
          .describe("Maximum wait (default 3000 ms)."),
        count: z.number().int().min(1).max(20).default(1).describe("Matches needed (default 1)."),
        include_existing: z
          .boolean()
          .default(false)
          .describe("Allow messages already in history to satisfy a positive wait."),
        after_id: z.number().int().min(0).optional().describe("Only match ids greater than this."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getActiveSessionService().waitForChatRegex({
          pattern: args.pattern,
          negative: args.negative,
          ...(args.channel !== undefined ? { channel: args.channel } : {}),
          ...(args.sender !== undefined ? { sender: args.sender } : {}),
          caseSensitive: args.case_sensitive,
          timeoutMs: args.timeout_ms,
          count: args.count,
          includeExisting: args.include_existing,
          ...(args.after_id !== undefined ? { afterId: args.after_id } : {}),
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "collect_chat_until",
    {
      title: "Collect matching chat messages until timeout or a stop condition",
      description:
        "Collect every chat/system message matching the optional contains/regex/channel/sender filters that arrives until timeout_ms, until until_contains/until_regex matches (the stop message is included if it matches the filters), or until max_count is reached. Returns all collected messages, count, stopped/stoppedBy, timedOut, and latestId.",
      inputSchema: z.object({
        channel: z
          .enum(["chat", "system", "game_info"])
          .optional()
          .describe("Optional chat channel filter."),
        sender: z
          .string()
          .min(1)
          .max(32)
          .optional()
          .describe("Optional sender substring/wildcard."),
        contains: z
          .string()
          .min(1)
          .max(300)
          .optional()
          .describe("Substring in rendered text/MOTD."),
        regex: z.string().min(1).max(500).optional().describe("Regex in rendered text/MOTD."),
        case_sensitive: z.boolean().default(false).describe("Case-sensitive matching."),
        timeout_ms: z
          .number()
          .int()
          .min(50)
          .max(120_000)
          .default(3000)
          .describe("Collection window in ms (default 3000)."),
        include_existing: z.boolean().default(false).describe("Include existing history messages."),
        after_id: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Only messages with id greater than this."),
        until_contains: z
          .string()
          .min(1)
          .max(300)
          .optional()
          .describe("Stop early once any new message contains this text."),
        until_regex: z.string().min(1).max(500).optional().describe("Stop early on this regex."),
        max_count: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Stop after this many matches."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getActiveSessionService().collectChatUntil({
          ...(args.channel !== undefined ? { channel: args.channel } : {}),
          ...(args.sender !== undefined ? { sender: args.sender } : {}),
          ...(args.contains !== undefined ? { contains: args.contains } : {}),
          ...(args.regex !== undefined ? { regex: args.regex } : {}),
          caseSensitive: args.case_sensitive,
          timeoutMs: args.timeout_ms,
          includeExisting: args.include_existing,
          ...(args.after_id !== undefined ? { afterId: args.after_id } : {}),
          ...(args.until_contains !== undefined ? { untilContains: args.until_contains } : {}),
          ...(args.until_regex !== undefined ? { untilRegex: args.until_regex } : {}),
          ...(args.max_count !== undefined ? { maxCount: args.max_count } : {}),
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "wait_for_window",
    {
      title: "Wait for an open, closed, or changed window",
      description:
        "Wait until the active bot or proxied session's open container/inventory window matches filters or changes. expect=open (default) waits for a matching window (returns immediately if already open), closed waits for no window, changed waits for the window snapshot to change. Filter by window id, type, title, slot, slot_empty, or item. Useful for GUI debugging after clicking a slot or opening a menu. Timeouts return found: false / timedOut: true; a session ending resolves with found: false / cancelled: true.",
      inputSchema: z.object({
        expect: z
          .enum(["open", "closed", "changed"])
          .default("open")
          .describe("What kind of window state to wait for (default open)."),
        window_id: z.number().int().min(0).max(255).optional().describe("Expected window id."),
        type: z
          .string()
          .min(1)
          .max(120)
          .optional()
          .describe("Window type substring or wildcard (for example generic_9x3)."),
        title: z
          .string()
          .min(1)
          .max(120)
          .optional()
          .describe("Window title substring or wildcard."),
        slot: z
          .number()
          .int()
          .min(0)
          .max(200)
          .optional()
          .describe("Restrict item/slot_empty filters to this window slot index."),
        slot_empty: z
          .boolean()
          .optional()
          .describe("When true with slot, wait until that slot is empty."),
        item: z
          .string()
          .min(1)
          .max(120)
          .optional()
          .describe("Item name/display-name substring or wildcard to find in the window."),
        timeout_ms: timeoutField,
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getActiveSessionService().waitForWindow({
          expect: args.expect,
          ...(args.window_id !== undefined ? { windowId: args.window_id } : {}),
          ...(args.type !== undefined ? { type: args.type } : {}),
          ...(args.title !== undefined ? { title: args.title } : {}),
          ...(args.slot !== undefined ? { slot: args.slot } : {}),
          ...(args.slot_empty !== undefined ? { slotEmpty: args.slot_empty } : {}),
          ...(args.item !== undefined ? { item: args.item } : {}),
          timeoutMs: args.timeout_ms,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "wait_for_window_settle",
    {
      title: "Wait for a window to settle or match a predicate",
      description:
        "Wait until the open window stops changing for quiet_ms (default 350 ms), or until its title/slot/item predicate matches. Returns settled/timedOut/cancelled, matched, waitedMs, lastChangeAgoMs, final live window, and the last authoritative packet snapshot. Avoids fixed sleeps when a server sends multiple intermediate window updates.",
      inputSchema: z.object({
        quiet_ms: z
          .number()
          .int()
          .min(25)
          .max(10_000)
          .default(350)
          .describe("Quiet period with no window changes before settling (default 350 ms)."),
        timeout_ms: timeoutField,
        ...windowPredicateFields,
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getActiveSessionService().waitForWindowSettle({
          quietMs: args.quiet_ms,
          timeoutMs: args.timeout_ms,
          ...(args.window_id !== undefined ? { windowId: args.window_id } : {}),
          ...(args.type !== undefined ? { type: args.type } : {}),
          ...(args.title !== undefined ? { title: args.title } : {}),
          ...(args.slot !== undefined ? { slot: args.slot } : {}),
          ...(args.slot_empty !== undefined ? { slotEmpty: args.slot_empty } : {}),
          ...(args.item !== undefined ? { item: args.item } : {}),
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  const slotWaitSchema = z.object({
    window_id: z.number().int().min(0).max(255).optional().describe("Expected window id."),
    type: z.string().min(1).max(120).optional().describe("Window type substring/wildcard."),
    title: z.string().min(1).max(120).optional().describe("Window title substring/wildcard."),
    slot: z.number().int().min(-999).max(200).optional().describe("Specific window slot index."),
    empty: z.boolean().optional().describe("Require the slot to be empty/non-empty."),
    name: z.string().min(1).max(120).optional().describe("Item name/display/custom name."),
    count: z.number().int().min(1).max(999).optional().describe("Exact stack count."),
    min_count: z.number().int().min(0).max(999).optional().describe("Minimum stack count."),
    max_count: z.number().int().min(0).max(999).optional().describe("Maximum stack count."),
    lore: z.string().min(1).max(300).optional().describe("Lore substring/wildcard."),
    pdc_key: z.string().min(1).max(200).optional().describe("PDC/custom_data key substring."),
    pdc_value: z.string().min(1).max(300).optional().describe("PDC/custom_data value text."),
    cursor_present: z.boolean().optional().describe("Wait for cursor item present/absent."),
    cursor_name: z.string().min(1).max(120).optional().describe("Cursor item name filter."),
    expect: z
      .enum(["match", "changed"])
      .default("match")
      .describe("Wait for a match or any window change that also matches filters."),
    timeout_ms: z
      .number()
      .int()
      .min(50)
      .max(120_000)
      .default(3000)
      .describe("Maximum wait (default 3000 ms)."),
  });
  registerJsonTool(
    server,
    "wait_for_slot",
    {
      title: "Wait for a window slot or menu predicate",
      description:
        "Wait until specific window slot content matches name/count/lore/PDC, a cursor item appears/disappears or matches, or menu title/id matches a predicate. Returns found/timedOut/cancelled, matchedSlot, waitedMs, the final live window, and the last authoritative snapshot/stateId.",
      inputSchema: slotWaitSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getActiveSessionService().waitForSlot({
          ...(args.window_id !== undefined ? { windowId: args.window_id } : {}),
          ...(args.type !== undefined ? { type: args.type } : {}),
          ...(args.title !== undefined ? { title: args.title } : {}),
          ...(args.slot !== undefined ? { slot: args.slot } : {}),
          ...(args.empty !== undefined ? { empty: args.empty } : {}),
          ...(args.name !== undefined ? { name: args.name } : {}),
          ...(args.count !== undefined ? { count: args.count } : {}),
          ...(args.min_count !== undefined ? { minCount: args.min_count } : {}),
          ...(args.max_count !== undefined ? { maxCount: args.max_count } : {}),
          ...(args.lore !== undefined ? { lore: args.lore } : {}),
          ...(args.pdc_key !== undefined ? { pdcKey: args.pdc_key } : {}),
          ...(args.pdc_value !== undefined ? { pdcValue: args.pdc_value } : {}),
          ...(args.cursor_present !== undefined ? { cursorPresent: args.cursor_present } : {}),
          ...(args.cursor_name !== undefined ? { cursorName: args.cursor_name } : {}),
          expect: args.expect,
          timeoutMs: args.timeout_ms,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "wait_for_scoreboard",
    {
      title: "Wait for scoreboard state",
      description:
        "Wait until a scoreboard position (sidebar, list, below_name, or any) becomes present, absent, or changes, optionally matching title or line text. Returns the full scoreboard state and matching entries. Useful for checking whether a server plugin actually sends the scoreboard update. Timeouts return found: false / timedOut: true; a session ending resolves with found: false / cancelled: true.",
      inputSchema: z.object({
        position: z
          .enum(["any", "sidebar", "list", "below_name"])
          .default("any")
          .describe("Scoreboard position to watch (default any)."),
        expect: z
          .enum(["present", "absent", "changed"])
          .default("present")
          .describe("What scoreboard state to wait for (default present)."),
        title: z
          .string()
          .min(1)
          .max(300)
          .optional()
          .describe("Optional scoreboard title substring or wildcard."),
        contains: z
          .string()
          .min(1)
          .max(300)
          .optional()
          .describe("Optional text substring or wildcard in title or any scoreboard line."),
        timeout_ms: timeoutField,
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getActiveSessionService().waitForScoreboard({
          position: args.position,
          expect: args.expect,
          ...(args.title !== undefined ? { title: args.title } : {}),
          ...(args.contains !== undefined ? { contains: args.contains } : {}),
          timeoutMs: args.timeout_ms,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "wait_for_entity",
    {
      title: "Wait for an entity to appear, disappear, or change",
      description:
        "Wait until an entity matching the optional entity_id, username, name, category, and max_distance filters is present, absent, or changes in the active bot or proxied session. Omitting filters watches any non-self entity within max_distance. changed compares detailed snapshots without the player-relative distance. Timeouts return found: false / timedOut: true; a session ending returns found: false / cancelled: true.",
      inputSchema: z.object({
        entity_id: z.number().int().optional().describe("Watch one tracked entity id."),
        username: z
          .string()
          .min(1)
          .max(32)
          .optional()
          .describe("Optional player username substring or wildcard."),
        name: z
          .string()
          .min(1)
          .max(120)
          .optional()
          .describe("Optional name/display-name/nametag substring or wildcard."),
        category: z
          .string()
          .min(1)
          .max(64)
          .optional()
          .describe(
            "Optional entity category substring/wildcard (player, living, vehicle, physics, display, falling_block, decoration, marker, other).",
          ),
        max_distance: z
          .number()
          .min(0)
          .max(512)
          .default(32)
          .describe("Maximum distance in blocks from the player (default 32)."),
        expect: z
          .enum(["present", "absent", "changed"])
          .default("present")
          .describe("What entity state to wait for (default present)."),
        timeout_ms: timeoutField,
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getActiveSessionService().waitForEntity({
          maxDistance: args.max_distance,
          expect: args.expect,
          timeoutMs: args.timeout_ms,
          ...(args.entity_id !== undefined ? { entityId: args.entity_id } : {}),
          ...(args.username !== undefined ? { username: args.username } : {}),
          ...(args.name !== undefined ? { name: args.name } : {}),
          ...(args.category !== undefined ? { category: args.category } : {}),
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "wait_for_block",
    {
      title: "Wait for a block state at coordinates",
      description:
        "Wait until the block at integer coordinates x, y, z in the active bot or proxied session matches block (expect=is), no longer matches block (expect=not), or changes to any block state (expect=changed, including loaded/unloaded or state ID changes). block is a block name/display-name substring or wildcard and is required for is/not. Timeouts return found: false / timedOut: true; a session ending returns found: false / cancelled: true.",
      inputSchema: z.object({
        ...blockCoordinates,
        expect: z
          .enum(["changed", "is", "not"])
          .default("changed")
          .describe(
            "Wait for any state change (default), a matching block, or a non-matching block.",
          ),
        block: z
          .string()
          .min(1)
          .max(120)
          .optional()
          .describe(
            "Block name/display-name substring or wildcard; required for expect=is or expect=not.",
          ),
        timeout_ms: timeoutField,
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getActiveSessionService().waitForBlock({
          position: { x: args.x, y: args.y, z: args.z },
          expect: args.expect,
          ...(args.block !== undefined ? { block: args.block } : {}),
          timeoutMs: args.timeout_ms,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );
}
