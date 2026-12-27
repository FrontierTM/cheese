import type {
  HiddenPacketType,
  HiddenPacketTypes,
  HiddenPresetId,
  PacketDirection,
  PacketSummary,
  PacketTypeInfo,
  ProtocolState,
} from "@shared/contracts/models";
import { payloadBasePacketName } from "@shared/protocol/customPayload";
import { hasControlCharacters, isRecord } from "@shared/validation/guards";

export const MAX_HIDDEN_NAME_LENGTH = 200;
export const MAX_HIDDEN_PACKET_TYPES_PER_VERSION = 500;

export const PROTOCOL_STATE_ORDER: readonly ProtocolState[] = [
  "handshaking",
  "status",
  "login",
  "configuration",
  "play",
];

export const PACKET_DIRECTION_ORDER: readonly PacketDirection[] = ["incoming", "outgoing"];

export interface HiddenPresetMeta {
  id: HiddenPresetId;
  name: string;
  description: string;
}

export const HIDDEN_PRESETS: readonly HiddenPresetMeta[] = [
  {
    id: "defaults",
    name: "Defaults",
    description: "Hide high-frequency movement, keep-alive, time, and chunk traffic.",
  },
  {
    id: "movement",
    name: "Movement noise",
    description: "Hide player and entity position, look, and teleport traffic.",
  },
  {
    id: "only-movement",
    name: "Player movement",
    description:
      "Hide every other play packet type so only player and entity movement remains visible.",
  },
  {
    id: "all",
    name: "Hide all",
    description: "Hide every packet type in this version's protocol catalog.",
  },
];

export const HIDDEN_PRESET_IDS: readonly HiddenPresetId[] = [
  "defaults",
  "movement",
  "only-movement",
  "all",
];

const DEFAULT_HIDDEN_NAMES = new Set([
  "block_change",
  "chunk_batch_finished",
  "chunk_batch_start",
  "chunk_biomes",
  "entity_action",
  "entity_head_rotation",
  "entity_look",
  "entity_metadata",
  "entity_move_look",
  "entity_teleport",
  "entity_update_attributes",
  "entity_velocity",
  "flying",
  "keep_alive",
  "look",
  "map_chunk",
  "map_chunk_bulk",
  "move_minecart",
  "multi_block_change",
  "ping",
  "ping_response",
  "player_input",
  "player_loaded",
  "player_position",
  "player_position_look",
  "player_look",
  "player_rotation",
  "pong",
  "position",
  "position_look",
  "rel_entity_move",
  "step_tick",
  "sync_entity_position",
  "teleport_confirm",
  "tick_end",
  "unload_chunk",
  "update_light",
  "update_time",
  "update_view_distance",
  "update_view_position",
  "vehicle_move",
]);

const MOVEMENT_HIDDEN_NAMES = new Set([
  "entity_head_rotation",
  "entity_look",
  "entity_move_look",
  "entity_teleport",
  "entity_velocity",
  "flying",
  "look",
  "move_minecart",
  "player_input",
  "player_loaded",
  "player_position",
  "player_position_look",
  "player_look",
  "player_rotation",
  "position",
  "position_look",
  "rel_entity_move",
  "steer_boat",
  "steer_vehicle",
  "sync_entity_position",
  "teleport_confirm",
  "vehicle_move",
]);

function isProtocolState(value: unknown): value is ProtocolState {
  return typeof value === "string" && (PROTOCOL_STATE_ORDER as readonly string[]).includes(value);
}

function isPacketDirection(value: unknown): value is PacketDirection {
  return value === "incoming" || value === "outgoing";
}

export function isHiddenPresetId(value: unknown): value is HiddenPresetId {
  return typeof value === "string" && (HIDDEN_PRESET_IDS as readonly string[]).includes(value);
}

export function hiddenPacketTypeKey(
  entry: Pick<HiddenPacketType, "state" | "direction" | "name">,
): string {
  return `${entry.state}\u0000${entry.direction}\u0000${entry.name}`;
}

/** Validate and normalise one untrusted hidden-packet entry. */
export function readHiddenPacketType(value: unknown): HiddenPacketType | null {
  if (!isRecord(value)) return null;
  const { name, state, direction, packetId } = value;
  if (typeof name !== "string") return null;
  const trimmed = name.trim();
  if (
    !trimmed ||
    trimmed.length > MAX_HIDDEN_NAME_LENGTH ||
    hasControlCharacters(trimmed) ||
    !isProtocolState(state) ||
    !isPacketDirection(direction)
  ) {
    return null;
  }
  if (
    packetId !== undefined &&
    (typeof packetId !== "number" ||
      !Number.isInteger(packetId) ||
      packetId < 0 ||
      packetId > 0xffff_ffff)
  ) {
    return null;
  }
  return {
    name: trimmed,
    state,
    direction,
    ...(packetId !== undefined ? { packetId } : {}),
  };
}

/** Validate a list of hidden-packet entries; duplicate entries are collapsed. */
export function readHiddenPacketTypeList(value: unknown): HiddenPacketType[] | null {
  if (!Array.isArray(value) || value.length > MAX_HIDDEN_PACKET_TYPES_PER_VERSION) return null;
  const entries: HiddenPacketType[] = [];
  for (const raw of value) {
    const entry = readHiddenPacketType(raw);
    if (!entry) return null;
    entries.push(entry);
  }
  return dedupeHiddenPacketTypes(entries);
}

function dedupeHiddenPacketTypes(entries: readonly HiddenPacketType[]): HiddenPacketType[] {
  const result: HiddenPacketType[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = hiddenPacketTypeKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ ...entry });
    if (result.length >= MAX_HIDDEN_PACKET_TYPES_PER_VERSION) break;
  }
  return result;
}

function isSafeVersionKey(version: string): boolean {
  return version !== "__proto__" && version !== "constructor" && version !== "prototype";
}

/**
 * Sanitize persisted hidden packet lists. Invalid entries are dropped so a
 * corrupt file degrades to "no hidden types" instead of failing bootstrap.
 */
export function sanitizeHiddenPacketTypesState(
  value: unknown,
  allowedVersions?: readonly string[],
): HiddenPacketTypes {
  if (!isRecord(value)) return {};
  const allowed = allowedVersions ? new Set(allowedVersions) : null;
  const result: HiddenPacketTypes = {};
  for (const [version, rawEntries] of Object.entries(value)) {
    if (!version || !isSafeVersionKey(version)) continue;
    if (allowed && !allowed.has(version)) continue;
    if (!Array.isArray(rawEntries)) continue;
    const entries: HiddenPacketType[] = [];
    const seen = new Set<string>();
    for (const raw of rawEntries) {
      if (entries.length >= MAX_HIDDEN_PACKET_TYPES_PER_VERSION) break;
      const entry = readHiddenPacketType(raw);
      if (!entry) continue;
      const key = hiddenPacketTypeKey(entry);
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push(entry);
    }
    if (entries.length > 0) result[version] = entries;
  }
  return result;
}

export interface HiddenPacketTarget {
  name: string;
  state: ProtocolState;
  direction: PacketDirection;
  packetId: number;
}

/**
 * True when an entry hides the target packet type. Base names match every
 * channel-qualified custom payload; `|channel` entries match exactly. The
 * numeric packet id is only used as a fallback for base names because custom
 * payload channels share one packet id.
 */
export function hiddenPacketTypeMatches(
  entry: HiddenPacketType,
  packet: HiddenPacketTarget,
): boolean {
  if (entry.state !== packet.state || entry.direction !== packet.direction) return false;
  const entryBase = payloadBasePacketName(entry.name);
  const packetBase = payloadBasePacketName(packet.name);
  if (entry.name !== entryBase) return entry.name === packet.name;
  if (packetBase === entryBase) return true;
  return entry.packetId !== undefined && entry.packetId === packet.packetId;
}

function hiddenEntriesForVersion(
  hidden: HiddenPacketTypes,
  version: string,
): readonly HiddenPacketType[] | undefined {
  return Object.hasOwn(hidden, version) ? hidden[version] : undefined;
}

/** True when a captured packet is hidden by its version's view-only list. */
export function isPacketHidden(packet: PacketSummary, hidden: HiddenPacketTypes): boolean {
  const entries = hiddenEntriesForVersion(hidden, packet.version);
  if (!entries || entries.length === 0) return false;
  return entries.some((entry) => hiddenPacketTypeMatches(entry, packet));
}

/** True when a catalog/observed packet type is currently hidden. */
export function isPacketTypeHidden(
  type: PacketTypeInfo,
  entries: readonly HiddenPacketType[],
): boolean {
  return entries.some((entry) => hiddenPacketTypeMatches(entry, type));
}

/** Count hidden packet types for one version (or across every stored version). */
export function hiddenPacketTypeCount(hidden: HiddenPacketTypes, version?: string): number {
  if (version !== undefined) return hiddenEntriesForVersion(hidden, version)?.length ?? 0;
  let total = 0;
  for (const entries of Object.values(hidden)) total += entries.length;
  return total;
}

/** Add or remove a packet type from a version's hidden list. */
export function toggleHiddenPacketType(
  entries: readonly HiddenPacketType[],
  type: PacketTypeInfo,
  hidden: boolean,
): HiddenPacketType[] {
  const baseName = payloadBasePacketName(type.name);
  const isBaseType = type.name === baseName;
  const touchesType = (entry: HiddenPacketType): boolean => {
    if (entry.state !== type.state || entry.direction !== type.direction) return false;
    if (hiddenPacketTypeMatches(entry, type)) return true;
    // A base type represents every channel of that payload packet.
    return isBaseType && payloadBasePacketName(entry.name) === baseName;
  };
  const remaining = entries.filter((entry) => !touchesType(entry));
  if (!hidden) return remaining;
  return dedupeHiddenPacketTypes([
    ...remaining,
    {
      name: type.name,
      state: type.state,
      direction: type.direction,
      packetId: type.packetId,
    },
  ]);
}

/** Resolve a built-in preset against one version's packet-type catalog. */
export function hiddenEntriesForPreset(
  types: readonly PacketTypeInfo[],
  preset: HiddenPresetId,
): HiddenPacketType[] {
  const selected =
    preset === "all"
      ? types
      : types.filter((type) => {
          if (type.state !== "play") return false;
          if (preset === "only-movement") return !MOVEMENT_HIDDEN_NAMES.has(type.name);
          const names = preset === "defaults" ? DEFAULT_HIDDEN_NAMES : MOVEMENT_HIDDEN_NAMES;
          return names.has(type.name);
        });
  return dedupeHiddenPacketTypes(
    selected.map((type) => ({
      name: type.name,
      state: type.state,
      direction: type.direction,
      packetId: type.packetId,
    })),
  );
}

export function comparePacketTypes(left: PacketTypeInfo, right: PacketTypeInfo): number {
  const stateDelta =
    PROTOCOL_STATE_ORDER.indexOf(left.state) - PROTOCOL_STATE_ORDER.indexOf(right.state);
  if (stateDelta !== 0) return stateDelta;
  const directionDelta =
    PACKET_DIRECTION_ORDER.indexOf(left.direction) -
    PACKET_DIRECTION_ORDER.indexOf(right.direction);
  if (directionDelta !== 0) return directionDelta;
  return left.name.localeCompare(right.name) || left.packetId - right.packetId;
}

/**
 * Append captured packet types that are absent from the protocol catalog (for
 * example unknown packet ids) so they can still be toggled from the hidden
 * types card.
 */
export function augmentPacketTypesWithCapture(
  types: readonly PacketTypeInfo[],
  packets: readonly PacketSummary[],
  version: string,
): PacketTypeInfo[] {
  const knownExact = new Set(types.map((type) => hiddenPacketTypeKey(type)));
  const knownBase = new Set(
    types.map((type) => hiddenPacketTypeKey({ ...type, name: payloadBasePacketName(type.name) })),
  );
  const extras = new Map<string, PacketTypeInfo>();
  for (const packet of packets) {
    if (packet.version !== version) continue;
    const baseName = payloadBasePacketName(packet.name);
    const key = hiddenPacketTypeKey(packet);
    if (knownExact.has(key) || knownBase.has(hiddenPacketTypeKey({ ...packet, name: baseName }))) {
      continue;
    }
    if (!extras.has(key)) {
      extras.set(key, {
        name: packet.name,
        packetId: packet.packetId,
        state: packet.state,
        direction: packet.direction,
      });
    }
  }
  return [...types, ...extras.values()].sort(comparePacketTypes);
}
