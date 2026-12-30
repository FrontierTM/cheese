import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AppService } from "@/main/app/AppService";
import { BOT_CONTROL_NAMES } from "@/main/bots/constants";
import type { BotLookInput } from "@/main/bots/types";
import { toCheeseError } from "./imageToolSupport";
import { blockCoordinates } from "./sessionSchemas";
import {
  CheeseToolError,
  DESTRUCTIVE_ANNOTATIONS,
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

const blockFaceSchema = z
  .enum(["top", "bottom", "north", "south", "east", "west"])
  .describe("Block face: top (+Y), bottom (-Y), north (-Z), south (+Z), west (-X), east (+X).");

const handSchema = z
  .enum(["main", "offhand"])
  .default("main")
  .describe("Which hand to use (default main).");

const settleField = z
  .number()
  .int()
  .min(0)
  .max(5000)
  .default(80)
  .describe(
    "Quiet time in milliseconds to keep collecting related server packets after the first outcome (0 disables, default 80).",
  );

const clickOverrideFields = {
  state_id: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      "Optional explicit stateId override for protocol testing (default: tracked server state id).",
    ),
  changed_slots: z
    .array(z.record(z.string(), z.unknown()))
    .optional()
    .describe(
      "Optional explicit changedSlots array override (entries use location and raw item, matching the decoded window_click schema).",
    ),
  cursor_item: z
    .unknown()
    .optional()
    .describe(
      "Optional explicit cursorItem prediction override (raw decoded protocol Slot value; null for empty cursor).",
    ),
};

function parseRawHexPayload(value: string): Buffer {
  const normalized = value.trim().replace(/^0x/i, "").replace(/\s+/g, "");
  if (!normalized || normalized.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(normalized)) {
    throw new CheeseToolError({
      code: "invalid_raw_hex",
      title: "Invalid raw packet payload",
      message: "raw_hex must be a non-empty even-length hexadecimal payload (packet id + body).",
      hint: "Pass hex such as 0a01 or 0a 01. Include the packet id as the first byte(s).",
    });
  }
  return Buffer.from(normalized, "hex");
}

export function registerSessionActionTools(server: McpServer, backend: AppService): void {
  registerJsonTool(
    server,
    "chat",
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
    "look",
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
    "control",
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
    "walk_to",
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
    "follow",
    {
      title: "Follow a player or entity",
      description:
        "Use dynamic A* pathfinding to follow a visible player (by username) or entity (by entity_id from get_state or get_entities) as the active bot or proxied Minecraft session player. Recalculates the route as the target moves. Use stop to stop following.",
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
            "Entity id from get_state or get_entities near the active player to follow instead of a player.",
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
    "stop",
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
    "click_slot",
    {
      title: "Click a menu or inventory slot",
      description:
        "Click a slot in the active bot or proxied Minecraft session player's open container/inventory window (or its player inventory). Use get_window, get_inventory, get_state, or get_hud to inspect menus and slot indexes first. Mode 0 = normal click, 1 = shift click, 2 = number-key/swap to hotbar slot in mouse_button, 3 = middle click, 4 = drop (mouse_button 0 drops one, 1 drops the stack), 5 = one raw drag click (vanilla drag needs multiple packets, so prefer normal/shift clicks for moving items), 6 = double click. For mode 0/1 mouse_button 0 = left, 1 = right; use select_slot to change the held hotbar slot.",
      inputSchema: z.object({
        slot: z
          .number()
          .int()
          .min(-999)
          .max(200)
          .describe("Window slot index (use -999 to click outside/drop held cursor item)."),
        mouse_button: z
          .number()
          .int()
          .min(0)
          .max(8)
          .default(0)
          .describe(
            "Button: 0 left, 1 right; for mode 2 the target hotbar slot 0–8; for mode 4 0 drops one and 1 drops the stack.",
          ),
        mode: z
          .number()
          .int()
          .min(0)
          .max(6)
          .default(0)
          .describe(
            "0 normal, 1 shift, 2 number key/swap, 3 middle, 4 drop, 5 raw drag click, 6 double click.",
          ),
        ...clickOverrideFields,
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ slot, mouse_button, mode, state_id, changed_slots, cursor_item }) => {
      try {
        const overrides =
          state_id !== undefined || changed_slots !== undefined || cursor_item !== undefined
            ? {
                ...(state_id !== undefined ? { stateId: state_id } : {}),
                ...(changed_slots !== undefined ? { changedSlots: changed_slots } : {}),
                ...(cursor_item !== undefined ? { cursorItem: cursor_item } : {}),
              }
            : undefined;
        return await backend
          .getActiveSessionService()
          .clickSlot(slot, mouse_button, mode, overrides);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "click_slot_and_wait",
    {
      title: "Click a slot and wait for the authoritative server outcome",
      description:
        "Atomically send a window slot click and wait for an authoritative server response (window change, window_items re-render, set_slot/set_cursor_item update, dialog change, chat response, or timeout). Returns the outgoing click (windowId, stateId, slot/mode, changedSlots, cursorItem prediction), before/after server window snapshots, slot/stateId diff, accepted/rejected/resynced/same-window-update classification, and captured response packets. Supports state_id/changed_slots/cursor_item overrides.",
      inputSchema: z.object({
        slot: z
          .number()
          .int()
          .min(-999)
          .max(200)
          .describe("Window slot index (-999 clicks outside/drops the cursor item)."),
        mouse_button: z
          .number()
          .int()
          .min(0)
          .max(8)
          .default(0)
          .describe("Button: 0 left, 1 right; mode 2 uses hotbar 0–8; mode 4 uses 0/1."),
        mode: z
          .number()
          .int()
          .min(0)
          .max(6)
          .default(0)
          .describe("0 normal, 1 shift, 2 number key/swap, 3 middle, 4 drop, 5 drag, 6 double."),
        ...clickOverrideFields,
        timeout_ms: z
          .number()
          .int()
          .min(50)
          .max(120_000)
          .default(3000)
          .describe("Maximum wait for an authoritative outcome (default 3000 ms)."),
        settle_ms: settleField,
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        const overrides =
          args.state_id !== undefined ||
          args.changed_slots !== undefined ||
          args.cursor_item !== undefined
            ? {
                ...(args.state_id !== undefined ? { stateId: args.state_id } : {}),
                ...(args.changed_slots !== undefined ? { changedSlots: args.changed_slots } : {}),
                ...(args.cursor_item !== undefined ? { cursorItem: args.cursor_item } : {}),
              }
            : undefined;
        return await backend.getActiveSessionService().clickSlotAndWait({
          slot: args.slot,
          mouseButton: args.mouse_button,
          mode: args.mode,
          ...(overrides ? { overrides } : {}),
          timeoutMs: args.timeout_ms,
          settleMs: args.settle_ms,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "submit_dialog",
    {
      title: "Submit a dialog action with typed inputs",
      description:
        "Choose a dialog action by button_index, label substring, or action_id, merge typed input values into its payload, send the validated serverbound custom_click_action packet, and wait for a dialog close/replace, window update, chat response, or timeout. Returns the outgoing packet, action details, outcome, and before/after dialog state.",
      inputSchema: z.object({
        button_index: z
          .number()
          .int()
          .min(0)
          .max(100)
          .optional()
          .describe("Action button index from get_dialog."),
        label: z.string().min(1).max(200).optional().describe("Action label substring/wildcard."),
        action_id: z.string().min(1).max(300).optional().describe("Explicit custom action id."),
        inputs: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("Typed dialog input values keyed by get_dialog input key."),
        payload: z
          .unknown()
          .optional()
          .describe("Explicit payload override (plain JS or NBT tag)."),
        timeout_ms: z
          .number()
          .int()
          .min(50)
          .max(120_000)
          .default(3000)
          .describe("Maximum wait for the dialog result (default 3000 ms)."),
        settle_ms: settleField,
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getActiveSessionService().submitDialog({
          ...(args.button_index !== undefined ? { buttonIndex: args.button_index } : {}),
          ...(args.label !== undefined ? { label: args.label } : {}),
          ...(args.action_id !== undefined ? { actionId: args.action_id } : {}),
          ...(args.inputs !== undefined ? { inputs: args.inputs } : {}),
          ...(args.payload !== undefined ? { payload: args.payload } : {}),
          timeoutMs: args.timeout_ms,
          settleMs: args.settle_ms,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "close_window",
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

  registerJsonTool(
    server,
    "select_slot",
    {
      title: "Select a hotbar slot",
      description:
        "Select hotbar slot 0–8 for the active Mineflayer bot or proxied Minecraft session player. Updates the held item and, for a proxied session, sends the serverbound held-item packet and mirrors the clientbound slot update to the real Minecraft client.",
      inputSchema: z.object({
        slot: z.number().int().min(0).max(8).describe("Hotbar slot index 0–8 (0 is the leftmost)."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ slot }) => {
      try {
        return await backend.getActiveSessionService().selectSlot(slot);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "use_item",
    {
      title: "Use or release the held item",
      description:
        "Right-click/use the active Mineflayer bot or proxied Minecraft session player's held item (eat, shield, bow, potion, ender pearl, and similar), or release an active use. Use action=use to start using and action=release to stop; duration_ms auto-releases after the given time. Works for both bots and proxied sessions; the proxied path sends use_item (or the legacy block_place form for 1.8) and block_dig status 5 on release.",
      inputSchema: z.object({
        hand: handSchema,
        action: z
          .enum(["use", "release"])
          .default("use")
          .describe("use starts using the item; release stops an active use (default use)."),
        duration_ms: z
          .number()
          .int()
          .min(50)
          .max(30_000)
          .optional()
          .describe("When action=use, automatically release after this many milliseconds."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ hand, action, duration_ms }) => {
      try {
        return await backend.getActiveSessionService().performItemUse({
          hand,
          action,
          ...(duration_ms !== undefined ? { durationMs: duration_ms } : {}),
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "interact_block",
    {
      title: "Interact with a block",
      description:
        "Right-click the active bot or proxied Minecraft session player's block at x, y, z on the given face: open chests and menus, press buttons, flip levers, open doors, use beds, or use the held item on a block. Use get_block first to inspect the target and wait_for_window to wait for a GUI. Works for both bots and proxied sessions via synthesized block_place/use_item_on packets.",
      inputSchema: z.object({
        ...blockCoordinates,
        face: blockFaceSchema.default("top"),
        hand: handSchema,
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getActiveSessionService().interactBlock({
          x: args.x,
          y: args.y,
          z: args.z,
          face: args.face,
          hand: args.hand,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "place_block",
    {
      title: "Place the held block",
      description:
        "Place the active Mineflayer bot or proxied Minecraft session player's held block into the destination x, y, z. against says which side of the destination touches the support block (default bottom = place on top of the block below); the packet clicks the opposite face of that support block. The destination must be empty or replaceable. Works for both bots and proxied sessions.",
      inputSchema: z.object({
        ...blockCoordinates,
        against: blockFaceSchema
          .default("bottom")
          .describe(
            "Which side of the destination touches the support block (default bottom = support is the block below).",
          ),
        hand: handSchema,
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getActiveSessionService().placeBlock({
          x: args.x,
          y: args.y,
          z: args.z,
          against: args.against,
          hand: args.hand,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "break_block",
    {
      title: "Break a block",
      description:
        "Dig the active Mineflayer bot or proxied Minecraft session player's block at x, y, z using the currently held item. Bots use Mineflayer digging (waits for the server block update); proxied sessions send block_dig start, wait for the estimated dig time, then send finish. Unbreakable blocks are rejected. Use wait_for_block to wait for the resulting block state.",
      inputSchema: z.object(blockCoordinates),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getActiveSessionService().breakBlock({
          x: args.x,
          y: args.y,
          z: args.z,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "attack_entity",
    {
      title: "Attack an entity",
      description:
        "Attack the tracked entity id as the active Mineflayer bot or proxied Minecraft session player. Find ids with get_entities, get_entity, or wait_for_entity. Bots call Mineflayer attack; proxied sessions send use_entity attack (or the dedicated attack packet where the protocol provides one).",
      inputSchema: z.object({
        entity_id: z.number().int().describe("Tracked entity id from get_entities or get_entity."),
      }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ entity_id }) => {
      try {
        return await backend.getActiveSessionService().attackEntity(entity_id);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "interact_entity",
    {
      title: "Interact with an entity",
      description:
        "Right-click/interact with the tracked entity id as the active Mineflayer bot or proxied Minecraft session player: villagers, mounts, NPCs, item frames, and similar. Find ids with get_entities, get_entity, or wait_for_entity. Works for both bots and proxied sessions.",
      inputSchema: z.object({
        entity_id: z.number().int().describe("Tracked entity id from get_entities or get_entity."),
        hand: handSchema,
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ entity_id, hand }) => {
      try {
        return await backend.getActiveSessionService().interactEntity(entity_id, hand);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "respawn",
    {
      title: "Respawn the active player",
      description:
        "Send the perform_respawn client command for the active Mineflayer bot or proxied Minecraft session player. Sends only when the session reports the player dead unless force is true; returns sent and aliveBefore. Use the death screen state or wait_for_window/wait_for_packet to verify the server response.",
      inputSchema: z.object({
        force: z
          .boolean()
          .default(false)
          .describe("Send even if the session does not report the player as dead (default false)."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ force }) => {
      try {
        return await backend.getActiveSessionService().respawn({ force });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "send_packet",
    {
      title: "Validate and send a serverbound play packet",
      description:
        "Validate one serverbound play-state packet name and decoded fields against the active bot or proxied session's Minecraft version, then send it to the live server. Validation checks required/conditional fields, mapper values, bitfields, arrays, buffers, and 64-bit integers, normalizes JSON-friendly values (decimal strings or $cheese bigint tags for 64-bit integers, hex strings or $cheese bytes tags for binary fields), and runs a dry-run encode. Invalid syntax is rejected with invalid_packet_syntax and nothing is sent. Valid packets return warnings for unknown/ignored fields plus a live-server warning. Call get_syntax_packet for the exact field schema and example and validate_packet to dry-run fields first. This is an advanced debugging tool: it can move the player, modify inventory, or change server state.",
      inputSchema: z.object({
        name: z
          .string()
          .min(1)
          .max(120)
          .describe("Serverbound play packet name (for example use_item or client_command)."),
        data: z
          .record(z.string(), z.unknown())
          .default({})
          .describe("Decoded packet fields matching get_syntax_packet for the active version."),
      }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ name, data }) => {
      try {
        return await backend.getActiveSessionService().sendPacket(name, data);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "send_packet_sequence",
    {
      title: "Validate and send a sequence of serverbound play packets",
      description:
        "Validate every packet in an ordered sequence against the active bot or proxied session's Minecraft version before sending anything, then send them in order with optional per-step delays. If any step fails validation, the whole call is rejected with invalid_packet_syntax and nothing is sent. Valid steps are normalized like send_packet, and each step reports sent/failed/skipped status, packetId, and validation warnings. delay_ms is waited before that step (0–10000 ms, default 0); total packets 1–50. stop_on_error (default true) skips remaining steps after a runtime send failure; set false to continue. Returns ok, sent/failed/skipped counts, waitedMs, a live-server caution, and per-step results. Useful for multi-packet GUI transactions, drag clicks, and protocol-order tests. Call validate_packet or get_syntax_packet first; this can change live server state.",
      inputSchema: z.object({
        packets: z
          .array(
            z.object({
              name: z
                .string()
                .min(1)
                .max(120)
                .describe(
                  "Serverbound play packet name (for example client_command or window_click).",
                ),
              data: z
                .record(z.string(), z.unknown())
                .default({})
                .describe(
                  "Decoded packet fields matching get_syntax_packet for the active version.",
                ),
              delay_ms: z
                .number()
                .int()
                .min(0)
                .max(10_000)
                .default(0)
                .describe("Delay in milliseconds waited before sending this step (default 0)."),
            }),
          )
          .min(1)
          .max(50),
        stop_on_error: z
          .boolean()
          .default(true)
          .describe(
            "Skip remaining steps if a step fails at send time (default true); set false to continue.",
          ),
      }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ packets, stop_on_error }) => {
      try {
        return await backend.getActiveSessionService().sendPacketSequence({
          packets: packets.map((packet) => ({
            name: packet.name,
            data: packet.data,
            delayMs: packet.delay_ms,
          })),
          stopOnError: stop_on_error,
        });
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "send_packet_and_wait",
    {
      title: "Send a packet and wait for expected replies",
      description:
        "Validate and send one serverbound play packet, and in the same call wait for expected replies: window update, slot change, dialog, chat, scoreboard change, any packet, or named packets, with timeout. The waiter is armed before sending so synchronous replies are not missed. Useful for multi-packet sequences and raw window or dialog experiments.",
      inputSchema: z.object({
        name: z.string().min(1).max(120).describe("Serverbound play packet name."),
        data: z
          .record(z.string(), z.unknown())
          .default({})
          .describe("Decoded packet fields matching get_syntax_packet."),
        timeout_ms: z
          .number()
          .int()
          .min(50)
          .max(120_000)
          .default(3000)
          .describe("Maximum wait for replies (default 3000 ms)."),
        settle_ms: settleField,
        expect: z
          .array(z.enum(["any", "window", "slot", "dialog", "chat", "scoreboard", "packet"]))
          .min(1)
          .default(["any"])
          .describe("Expected reply categories (any matches any incoming packet)."),
        wait_names: z
          .array(z.string().min(1).max(120))
          .max(20)
          .optional()
          .describe("Optional explicit reply packet name patterns (ANDed with categories)."),
        wait_contains: z
          .string()
          .min(1)
          .max(300)
          .optional()
          .describe("Optional substring in reply decoded JSON."),
        wait_regex: z.string().min(1).max(500).optional().describe("Optional regex in reply JSON."),
        wait_direction: z
          .enum(["incoming", "outgoing"])
          .default("incoming")
          .describe("Reply direction to watch (default incoming)."),
        include_data: z.boolean().default(true).describe("Include decoded reply data."),
        include_raw_hex: z.boolean().default(false).describe("Include raw reply hex."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        return await backend.getActiveSessionService().sendPacketAndWait({
          name: args.name,
          data: args.data,
          timeoutMs: args.timeout_ms,
          settleMs: args.settle_ms,
          expect: [...args.expect],
          ...(args.wait_names !== undefined ? { waitNames: args.wait_names } : {}),
          ...(args.wait_contains !== undefined ? { waitContains: args.wait_contains } : {}),
          ...(args.wait_regex !== undefined ? { waitRegex: args.wait_regex } : {}),
          waitDirection: args.wait_direction,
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
    "inject_client_packet",
    {
      title: "Inject a synthetic clientbound play packet into the proxied client",
      description:
        'Validate a clientbound (incoming) play-state packet against the active proxied session\'s Minecraft version and inject it into the local Minecraft client only, without sending anything to the server. Useful for testing GUIs, scoreboards, chat, titles, and HUD rendering without a cooperating server (for example system_chat, open_window, scoreboard_objective, scoreboard_score, scoreboard_display_objective, set_title_text, set_title_subtitle, set_title_time). The packet is validated/normalized and encoded like send_packet, written to the real local client, and fed into Cheese\'s packet-derived observer/HUD/renderer so get_chat, get_window, get_scoreboard, get_hud, and screenshots reflect it. Only works when a proxied session is active (not a launched bot); nothing is sent upstream. Use get_syntax_packet and validate_packet with direction incoming to see field names and example data for the active version. NBT component fields (for example system_chat content, titles, and open_window windowTitle) use prismarine-nbt JSON such as {"type":"compound","value":{"text":{"type":"string","value":"Hello"}}}; validate_packet cannot check NBT internals. This can desynchronize the local client from the server until the next server update.',
      inputSchema: z.object({
        name: z
          .string()
          .min(1)
          .max(120)
          .describe("Clientbound play packet name (for example system_chat or open_window)."),
        data: z
          .record(z.string(), z.unknown())
          .default({})
          .describe(
            "Decoded clientbound packet fields matching get_syntax_packet direction=incoming.",
          ),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ name, data }) => {
      try {
        return await backend.getActiveSessionService().injectClientPacket(name, data);
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );

  registerJsonTool(
    server,
    "send_unsafe_packet",
    {
      title: "Send an unchecked serverbound play packet or raw payload",
      description:
        "Send one serverbound play-state packet without syntax validation or field normalization. With name + data, Cheese passes the decoded name/fields straight to the session's protocol encoder (unknown names, missing/unknown fields, or invalid values may encode unpredictably or be rejected). With raw_hex instead of name/data, Cheese parses even-length hex payload bytes (packet id + body, optional 0x prefix/spaces) and writes them directly to the active bot or proxied session's upstream connection, bypassing both the schema and encoder for true raw-payload injection. Exactly one of raw_hex or name/data must be provided. Returns validated: false (and raw: true plus rawBytes/rawHex for raw payloads). Use send_packet/validate_packet with get_syntax_packet for normal validated sends; use this only for deliberate malformed-packet/server-bug testing. This can change live server state.",
      inputSchema: z.object({
        name: z
          .string()
          .min(1)
          .max(120)
          .optional()
          .describe(
            "Packet name passed directly to the session protocol encoder; required without raw_hex.",
          ),
        data: z
          .record(z.string(), z.unknown())
          .optional()
          .describe(
            "Decoded fields passed directly to the session protocol encoder; omit with raw_hex.",
          ),
        raw_hex: z
          .string()
          .min(2)
          .max(2_097_152)
          .optional()
          .describe(
            "Raw payload bytes (packet id + body) as even-length hex, written directly without encoder validation. Cannot be combined with name/data.",
          ),
      }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ name, data, raw_hex }) => {
      if (raw_hex !== undefined) {
        if (name !== undefined || data !== undefined) {
          throw new CheeseToolError({
            code: "invalid_packet_request",
            title: "Conflicting packet input",
            message: "Pass either raw_hex or name/data to send_unsafe_packet, not both.",
            hint: "Use raw_hex alone for raw payload injection, or name + data for encoder pass-through.",
          });
        }
        const raw = parseRawHexPayload(raw_hex);
        try {
          return await backend.getActiveSessionService().sendUnsafeRawPacket(raw);
        } catch (error) {
          throw toCheeseError(error);
        }
      }
      if (name === undefined) {
        throw new CheeseToolError({
          code: "invalid_packet_name",
          title: "Packet name is required",
          message: "Pass name + data, or pass raw_hex for raw payload injection.",
        });
      }
      try {
        return await backend.getActiveSessionService().sendUnsafePacket(name, data ?? {});
      } catch (error) {
        throw toCheeseError(error);
      }
    },
  );
}
