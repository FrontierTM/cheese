import type { PacketEntityInfo } from "@shared/contracts/models";
import { canonicalEntityType, entityDisplayName } from "@shared/entities/entityMeta";
import { asRecord, field, finiteNumber, recordOf, type UnknownRecord } from "./fields";
import { simplifyNbtValue } from "./nbt";
import type {
  EntityEquipmentRender,
  EntityMetadataRowRender,
  EntityRenderScene,
  EntityVectorRender,
} from "./packetScene";
import { parseTextComponent, runsToPlainText } from "./text";
import type { MinecraftTextRun } from "./textTypes";
import { isMinecraftVersionAtLeast } from "./version";

const SPAWN_PACKET_NAMES = new Set([
  "spawn_entity",
  "spawn_entity_living",
  "named_entity_spawn",
  "spawn_entity_painting",
  "spawn_entity_experience_orb",
  "spawn_entity_weather",
]);

const METADATA_LABELS: Readonly<Record<number, string>> = {
  0: "Flags",
  1: "Air",
  2: "Custom name",
  3: "Name visible",
  4: "Silent",
  5: "No gravity",
  6: "Pose",
  7: "Health",
  8: "Item",
  9: "Block state",
  10: "Rotation",
  11: "Translation",
  12: "Scale",
  13: "Left rotation",
  14: "Right rotation",
  15: "Billboard",
};

const EQUIPMENT_SLOT_NAMES: Readonly<Record<number, string>> = {
  0: "Main hand",
  1: "Off hand",
  2: "Boots",
  3: "Leggings",
  4: "Chestplate",
  5: "Helmet",
  6: "Body",
  7: "Saddle",
};

const ANIMATION_NAMES: Readonly<Record<number, string>> = {
  0: "Swing main arm",
  1: "Hurt",
  2: "Wake up",
  3: "Swing off hand",
  4: "Critical effect",
  5: "Magic critical effect",
};

function entityIdOf(record: UnknownRecord): number | null {
  const value = finiteNumber(field(record, "entityId", "entity_id", "id"));
  return value === null ? null : Math.trunc(value);
}

function normalizeUuid(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized || null;
}

function normalizeAngle(degrees: number): number {
  const wrapped = ((((degrees + 180) % 360) + 360) % 360) - 180;
  const normalized = wrapped === -180 ? 180 : wrapped;
  return Math.round(normalized * 10) / 10;
}

function normalizeAngleByte(value: unknown): number | null {
  const numeric = finiteNumber(value);
  if (numeric === null) return null;
  return normalizeAngle((numeric * 360) / 256);
}

function normalizeDegrees(value: unknown): number | null {
  const numeric = finiteNumber(value);
  if (numeric === null) return null;
  return normalizeAngle(numeric);
}

function positionComponent(value: unknown): number | null {
  return finiteNumber(value);
}

function readPosition(record: UnknownRecord): EntityVectorRender | null {
  const nested = recordOf(field(record, "location", "position"));
  const source = nested ?? record;
  const x = positionComponent(field(source, "x"));
  const y = positionComponent(field(source, "y"));
  const z = positionComponent(field(source, "z"));
  if (x === null || y === null || z === null) return null;
  return { x, y, z };
}

function roundVector(vector: EntityVectorRender): EntityVectorRender {
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return { x: round(vector.x), y: round(vector.y), z: round(vector.z) };
}

function readVelocity(value: unknown): EntityVectorRender | null {
  const record = recordOf(value);
  if (!record) return null;
  const x = finiteNumber(field(record, "x"));
  const y = finiteNumber(field(record, "y"));
  const z = finiteNumber(field(record, "z"));
  if (x === null || y === null || z === null) return null;
  return roundVector({ x: x / 8000, y: y / 8000, z: z / 8000 });
}

function readDelta(record: UnknownRecord, version: string): EntityVectorRender | null {
  const x = finiteNumber(field(record, "dX", "dx"));
  const y = finiteNumber(field(record, "dY", "dy"));
  const z = finiteNumber(field(record, "dZ", "dz"));
  if (x === null || y === null || z === null) return null;
  const divisor = isMinecraftVersionAtLeast(version, "1.9") ? 4096 : 32;
  return roundVector({ x: x / divisor, y: y / divisor, z: z / divisor });
}

function normalizeSpawnPosition(
  position: EntityVectorRender | null,
  version: string,
): EntityVectorRender | null {
  if (!position) return null;
  if (isMinecraftVersionAtLeast(version, "1.9")) return position;
  return roundVector({ x: position.x / 32, y: position.y / 32, z: position.z / 32 });
}

function formatVector(vector: EntityVectorRender | null): string {
  if (!vector) return "—";
  const format = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2));
  return `${format(vector.x)}, ${format(vector.y)}, ${format(vector.z)}`;
}

function entityTypeFromRecord(record: UnknownRecord, name: string): string | null {
  if (name === "named_entity_spawn") return "player";
  if (name === "spawn_entity_painting") return "painting";
  if (name === "spawn_entity_experience_orb") return "experience_orb";
  if (name === "spawn_entity_weather") return "lightning_bolt";
  const raw = field(record, "type", "entityType", "entity_type");
  if (typeof raw === "string" && raw.trim()) {
    const canonical = canonicalEntityType(raw);
    if (canonical) return canonical;
  }
  return null;
}

function formatMetadataValue(type: string, value: unknown): string {
  if (value === null || value === undefined) return "—";
  const lowerType = type.toLowerCase();
  if (lowerType.includes("component") || lowerType === "string" || lowerType.includes("chat")) {
    if (typeof value === "string") return value;
    const text = runsToPlainText(parseTextComponent(value)).trim();
    if (text) return text;
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return value;
  const record = recordOf(value);
  if (record) {
    const x = finiteNumber(field(record, "x"));
    const y = finiteNumber(field(record, "y"));
    const z = finiteNumber(field(record, "z"));
    if (x !== null && y !== null && z !== null) {
      return formatVector({ x, y, z });
    }
    if (record.text !== undefined || record.translate !== undefined || record.extra !== undefined) {
      const text = runsToPlainText(parseTextComponent(record)).trim();
      if (text) return text;
    }
    const itemId = field(record, "itemId", "blockId", "id");
    if (itemId !== undefined && itemId !== null) {
      const count = finiteNumber(field(record, "itemCount", "count")) ?? 1;
      return `${formatItemId(itemId)}${count > 1 ? ` x${Math.trunc(count)}` : ""}`;
    }
    const serialized = JSON.stringify(record);
    return serialized.length > 80 ? `${serialized.slice(0, 77)}...` : serialized;
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? "[]" : `[${value.length} value${value.length === 1 ? "" : "s"}]`;
  }
  return String(value);
}

function formatItemId(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value >= 0 ? `item:${Math.trunc(value)}` : "empty";
  }
  if (typeof value === "string") {
    return value.replace(/^minecraft:/, "").replace(/[_-]+/g, " ");
  }
  return String(value);
}

function describeItemStack(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const simplified = simplifyNbtValue(value);
  if (typeof simplified === "string") return simplified.trim() || null;
  const record = asRecord(simplified);
  if (!record) return null;
  if (record.present === false) return null;
  const count = finiteNumber(field(record, "itemCount", "count"));
  if (count !== null && count <= 0) return null;
  const id = field(record, "itemId", "blockId", "id", "name");
  if (id === undefined || id === null) return null;
  const countValue = Math.max(1, Math.trunc(count ?? 1));
  return `${formatItemId(id)}${countValue > 1 ? ` x${countValue}` : ""}`;
}

function parseMetadataRows(record: UnknownRecord): {
  rows: EntityMetadataRowRender[];
  nameRuns: MinecraftTextRun[] | null;
  nameText: string | null;
} {
  const rawMetadata = field(record, "metadata");
  if (!Array.isArray(rawMetadata)) return { rows: [], nameRuns: null, nameText: null };
  const rows: EntityMetadataRowRender[] = [];
  let nameRuns: MinecraftTextRun[] | null = null;
  let nameText: string | null = null;
  for (const rawEntry of rawMetadata.slice(0, 24)) {
    const entry = recordOf(rawEntry);
    if (!entry) continue;
    const keyValue = finiteNumber(field(entry, "key", "index", "id"));
    const key =
      keyValue === null
        ? String(field(entry, "key", "index", "id") ?? "")
        : String(Math.trunc(keyValue));
    const type = String(field(entry, "type") ?? "value");
    const rawValue = field(entry, "value");
    const text = formatMetadataValue(type, rawValue);
    const numericKey = keyValue === null ? -1 : Math.trunc(keyValue);
    const label = METADATA_LABELS[numericKey] ?? `Data ${key}`;
    rows.push({ key, label, type, value: text });

    if (
      numericKey === 2 &&
      rawValue !== null &&
      rawValue !== undefined &&
      (type.toLowerCase().includes("component") || type.toLowerCase() === "string")
    ) {
      const runs = parseTextComponent(rawValue);
      const plain = runsToPlainText(runs).trim();
      if (plain) {
        nameRuns = runs;
        nameText = plain;
      }
    }
  }
  return { rows, nameRuns, nameText };
}

function parseEquipment(record: UnknownRecord): EntityEquipmentRender[] {
  const rows: EntityEquipmentRender[] = [];
  const equipments = field(record, "equipments", "equipment");
  if (Array.isArray(equipments)) {
    for (const rawEntry of equipments.slice(0, 12)) {
      const entry = recordOf(rawEntry);
      if (!entry) continue;
      const slotRaw = finiteNumber(field(entry, "slot"));
      const item = describeItemStack(field(entry, "item", "contents"));
      if (!item) continue;
      const slotIndex = slotRaw === null ? -1 : Math.trunc(slotRaw);
      const slot = EQUIPMENT_SLOT_NAMES[slotIndex] ?? `Slot ${slotIndex}`;
      rows.push({ slot, item });
    }
    return rows;
  }
  const item = describeItemStack(field(record, "item", "contents"));
  if (item) {
    const slotRaw = finiteNumber(field(record, "slot"));
    const slotIndex = slotRaw === null ? -1 : Math.trunc(slotRaw);
    rows.push({ slot: EQUIPMENT_SLOT_NAMES[slotIndex] ?? `Slot ${slotIndex}`, item });
  }
  return rows;
}

function readPlayerProfile(
  version: string,
  record: UnknownRecord,
  uuid: string | null,
  entities?: PacketEntityInfo,
): { playerName: string | null; skinUrl: string | null; slim: boolean } {
  let playerName: string | null = null;
  let skinUrl: string | null = null;
  let slim = false;
  if (uuid && entities?.playerSkins) {
    const skin = entities.playerSkins.find((entry) => entry.uuid.toLowerCase() === uuid);
    if (skin) {
      playerName = skin.name ?? null;
      skinUrl = skin.skinUrl ?? null;
      slim = skin.slim === true;
    }
  }
  if (!playerName) {
    const name = field(record, "playerName", "name");
    if (typeof name === "string" && name.trim()) playerName = name.trim();
  }
  void version;
  return { playerName, skinUrl, slim };
}

function emptyScene(
  label: string,
  action: EntityRenderScene["action"],
  note?: string,
): EntityRenderScene {
  return {
    kind: "entity",
    label,
    ...(note ? { note } : {}),
    action,
    event: label,
    entityId: null,
    entityType: null,
    entityName: label,
    nameRuns: null,
    uuid: null,
    playerName: null,
    skinUrl: null,
    slim: false,
    position: null,
    rotation: { yaw: null, pitch: null, headYaw: null },
    velocity: null,
    delta: null,
    metadata: [],
    equipment: [],
    removedIds: [],
    onGround: null,
    details: [],
  };
}

export interface EntityPacketSceneInput {
  version: string;
  name: string;
  record: UnknownRecord;
  entities?: PacketEntityInfo;
}

/** Build a visual entity card/preview scene for spawn, update, and removal packets. */
export function buildEntityScene(input: EntityPacketSceneInput): EntityRenderScene | null {
  const { version, name, record, entities } = input;
  const entityId = entityIdOf(record);
  const metadata = parseMetadataRows(record);

  if (name === "entity_destroy" || name === "destroy_entity") {
    const removedIds: number[] = [];
    const rawList = field(record, "entityIds", "entity_ids", "entityId", "entity_id");
    if (Array.isArray(rawList)) {
      for (const entry of rawList) {
        const numeric = finiteNumber(entry);
        if (numeric !== null) removedIds.push(Math.trunc(numeric));
      }
    } else if (rawList !== undefined) {
      const numeric = finiteNumber(rawList);
      if (numeric !== null) removedIds.push(Math.trunc(numeric));
    }
    const scene = emptyScene(
      removedIds.length === 1
        ? `Entity #${removedIds[0]} removed`
        : `Entities removed (${removedIds.length})`,
      "remove",
      removedIds.length > 0
        ? `entity_destroy removes ${removedIds.length} entit${removedIds.length === 1 ? "y" : "ies"} from the client.`
        : "entity_destroy removes entities from the client.",
    );
    scene.removedIds = removedIds;
    scene.entityId = removedIds[0] ?? entityId;
    scene.entityName = scene.label;
    return scene;
  }

  if (SPAWN_PACKET_NAMES.has(name)) {
    const spawnInfo = entities?.spawns?.find((spawn) => spawn.key === `e:${entityId}`);
    const entityType = spawnInfo?.type ?? entityTypeFromRecord(record, name);
    const uuid =
      normalizeUuid(field(record, "playerUUID", "objectUUID", "entityUUID", "uuid")) ??
      spawnInfo?.uuid ??
      null;
    const profile = readPlayerProfile(version, record, uuid, entities);
    let position = normalizeSpawnPosition(readPosition(record), version);
    if (name === "spawn_entity_painting") {
      const location = readPosition(record);
      if (location)
        position = roundVector({ x: location.x + 0.5, y: location.y, z: location.z + 0.5 });
    }
    const yaw = normalizeAngleByte(field(record, "yaw", "rotation"));
    const pitch = normalizeAngleByte(field(record, "pitch"));
    const headYaw = normalizeAngleByte(field(record, "headPitch", "headYaw"));
    const velocity = readVelocity(field(record, "velocity"));
    const entityName =
      metadata.nameText ??
      profile.playerName ??
      (entityType
        ? entityDisplayName(entityType)
        : entityId === null
          ? "Entity"
          : `Entity #${entityId}`);
    const displayType = entityType ? entityDisplayName(entityType) : null;
    const label = `${displayType ?? entityName} spawned`;
    const details: Array<{ label: string; value: string }> = [];
    if (position) details.push({ label: "Position", value: formatVector(position) });
    if (velocity) details.push({ label: "Velocity", value: formatVector(velocity) });
    if (record.onGround !== undefined) {
      details.push({ label: "On ground", value: record.onGround ? "Yes" : "No" });
    }
    if (name === "spawn_entity_painting") {
      const title = field(record, "title");
      if (title !== undefined && title !== null)
        details.push({ label: "Painting", value: String(title) });
    }
    if (name === "spawn_entity" && field(record, "objectData") !== undefined) {
      details.push({ label: "Object data", value: String(field(record, "objectData")) });
    }
    const parts: string[] = [];
    if (entityId !== null) parts.push(`entity #${entityId}`);
    if (position) parts.push(`at ${formatVector(position)}`);
    if (yaw !== null || pitch !== null) {
      parts.push(`yaw ${yaw ?? "?"}° · pitch ${pitch ?? "?"}°`);
    }
    if (parts.length === 0) parts.push("spawn packet");
    const note = `${parts.join(" · ")}.`;

    return {
      kind: "entity",
      label,
      note,
      action: "spawn",
      event: label,
      entityId,
      entityType,
      entityName,
      nameRuns: metadata.nameRuns,
      uuid,
      playerName: profile.playerName,
      skinUrl: profile.skinUrl,
      slim: profile.slim,
      position,
      rotation: { yaw, pitch, headYaw },
      velocity,
      delta: null,
      metadata: metadata.rows,
      equipment: parseEquipment(record),
      removedIds: [],
      onGround: typeof record.onGround === "boolean" ? record.onGround : null,
      details,
    };
  }

  if (name === "entity_metadata" || name === "set_entity_metadata") {
    const scene = emptyScene(
      "Entity metadata",
      "update",
      entityId === null
        ? `${metadata.rows.length} metadata entr${metadata.rows.length === 1 ? "y" : "ies"} received.`
        : `Entity #${entityId} metadata update · ${metadata.rows.length} entr${metadata.rows.length === 1 ? "y" : "ies"}.`,
    );
    scene.entityId = entityId;
    scene.entityName =
      metadata.nameText ?? (entityId === null ? "Entity metadata" : `Entity #${entityId}`);
    scene.nameRuns = metadata.nameRuns;
    scene.metadata = metadata.rows;
    scene.equipment = parseEquipment(record);
    return scene;
  }

  if (name === "entity_velocity") {
    const velocity = readVelocity(field(record, "velocity"));
    const scene = emptyScene(
      "Entity velocity",
      "update",
      `Entity #${entityId ?? "?"} velocity set to ${formatVector(velocity)}.`,
    );
    scene.entityId = entityId;
    scene.entityName = entityId === null ? "Entity velocity" : `Entity #${entityId}`;
    scene.velocity = velocity;
    scene.details = [{ label: "Velocity", value: formatVector(velocity) }];
    return scene;
  }

  if (name === "rel_entity_move" || name === "entity_move_look") {
    const delta = readDelta(record, version);
    const yaw = name === "entity_move_look" ? normalizeAngleByte(field(record, "yaw")) : null;
    const pitch = name === "entity_move_look" ? normalizeAngleByte(field(record, "pitch")) : null;
    const scene = emptyScene(
      name === "entity_move_look" ? "Entity moved and rotated" : "Entity moved",
      "update",
      `Entity #${entityId ?? "?"} moved by ${formatVector(delta)}.`,
    );
    scene.entityId = entityId;
    scene.entityName = entityId === null ? "Entity" : `Entity #${entityId}`;
    scene.delta = delta;
    scene.rotation = { yaw, pitch, headYaw: null };
    scene.onGround = typeof record.onGround === "boolean" ? record.onGround : null;
    scene.details = [
      { label: "Delta", value: formatVector(delta) },
      ...(scene.onGround === null
        ? []
        : [{ label: "On ground", value: scene.onGround ? "Yes" : "No" }]),
    ];
    return scene;
  }

  if (name === "entity_look") {
    const yaw = normalizeAngleByte(field(record, "yaw"));
    const pitch = normalizeAngleByte(field(record, "pitch"));
    const scene = emptyScene(
      "Entity rotated",
      "update",
      `Entity #${entityId ?? "?"} rotated to yaw ${yaw ?? "?"}°, pitch ${pitch ?? "?"}°.`,
    );
    scene.entityId = entityId;
    scene.entityName = entityId === null ? "Entity" : `Entity #${entityId}`;
    scene.rotation = { yaw, pitch, headYaw: null };
    scene.onGround = typeof record.onGround === "boolean" ? record.onGround : null;
    scene.details = [
      { label: "Yaw", value: yaw === null ? "—" : `${yaw}°` },
      { label: "Pitch", value: pitch === null ? "—" : `${pitch}°` },
    ];
    return scene;
  }

  if (name === "entity_teleport" || name === "sync_entity_position") {
    const rawPosition = readPosition(record);
    const position = normalizeSpawnPosition(rawPosition, version);
    const modernAngles = isMinecraftVersionAtLeast(version, "1.21.3");
    const yaw = modernAngles
      ? normalizeDegrees(field(record, "yaw"))
      : normalizeAngleByte(field(record, "yaw"));
    const pitch = modernAngles
      ? normalizeDegrees(field(record, "pitch"))
      : normalizeAngleByte(field(record, "pitch"));
    const scene = emptyScene(
      name === "sync_entity_position" ? "Entity position synced" : "Entity teleported",
      "update",
      `Entity #${entityId ?? "?"} teleported to ${formatVector(position)}.`,
    );
    scene.entityId = entityId;
    scene.entityName = entityId === null ? "Entity" : `Entity #${entityId}`;
    scene.position = position;
    scene.rotation = { yaw, pitch, headYaw: null };
    scene.onGround = typeof record.onGround === "boolean" ? record.onGround : null;
    scene.details = [
      { label: "Position", value: formatVector(position) },
      { label: "Yaw", value: yaw === null ? "—" : `${yaw}°` },
      { label: "Pitch", value: pitch === null ? "—" : `${pitch}°` },
    ];
    return scene;
  }

  if (name === "entity_head_rotation") {
    const headYaw = normalizeAngleByte(field(record, "headYaw", "yaw"));
    const scene = emptyScene(
      "Entity head rotation",
      "update",
      `Entity #${entityId ?? "?"} head yaw set to ${headYaw ?? "?"}°.`,
    );
    scene.entityId = entityId;
    scene.entityName = entityId === null ? "Entity" : `Entity #${entityId}`;
    scene.rotation = { yaw: null, pitch: null, headYaw };
    scene.details = [{ label: "Head yaw", value: headYaw === null ? "—" : `${headYaw}°` }];
    return scene;
  }

  if (name === "player_rotation") {
    const yaw = normalizeDegrees(field(record, "yaw"));
    const pitch = normalizeDegrees(field(record, "pitch"));
    const scene = emptyScene(
      "Player rotation",
      "update",
      `Local player rotation yaw ${yaw ?? "?"}°, pitch ${pitch ?? "?"}°.`,
    );
    scene.entityType = "player";
    scene.entityName = "Player";
    scene.rotation = { yaw, pitch, headYaw: null };
    scene.details = [
      { label: "Yaw", value: yaw === null ? "—" : `${yaw}°` },
      { label: "Pitch", value: pitch === null ? "—" : `${pitch}°` },
    ];
    return scene;
  }

  if (name === "entity_equipment") {
    const equipment = parseEquipment(record);
    const scene = emptyScene(
      "Entity equipment",
      "update",
      `Entity #${entityId ?? "?"} equipment update.`,
    );
    scene.entityId = entityId;
    scene.entityName = entityId === null ? "Entity" : `Entity #${entityId}`;
    scene.equipment = equipment;
    return scene;
  }

  if (name === "entity_status") {
    const status = finiteNumber(field(record, "entityStatus", "status"));
    const scene = emptyScene(
      "Entity status",
      "update",
      `Entity #${entityId ?? "?"} status ${status === null ? "?" : Math.trunc(status)}.`,
    );
    scene.entityId = entityId;
    scene.entityName = entityId === null ? "Entity" : `Entity #${entityId}`;
    scene.details = [
      { label: "Status", value: status === null ? "—" : String(Math.trunc(status)) },
    ];
    return scene;
  }

  if (name === "animation") {
    const animationRaw = finiteNumber(field(record, "animation"));
    const animation = animationRaw === null ? null : Math.trunc(animationRaw);
    const animationName =
      animation === null ? null : (ANIMATION_NAMES[animation] ?? `Animation ${animation}`);
    const scene = emptyScene(
      "Entity animation",
      "update",
      `Entity #${entityId ?? "?"} · ${animationName ?? "animation"}.`,
    );
    scene.entityId = entityId;
    scene.entityName = entityId === null ? "Entity" : `Entity #${entityId}`;
    scene.details = [{ label: "Animation", value: animationName ?? "—" }];
    return scene;
  }

  if (name === "attach_entity") {
    const vehicleId = finiteNumber(field(record, "vehicleId", "vehicle_id"));
    const scene = emptyScene(
      "Entity attached",
      "update",
      `Entity #${entityId ?? "?"} ${vehicleId === 0 ? "detached" : `attached to vehicle #${vehicleId === null ? "?" : Math.trunc(vehicleId)}`}.`,
    );
    scene.entityId = entityId;
    scene.entityName = entityId === null ? "Entity" : `Entity #${entityId}`;
    scene.details = [
      {
        label: "Vehicle",
        value:
          vehicleId === null
            ? "—"
            : Math.trunc(vehicleId) === 0
              ? "None"
              : `#${Math.trunc(vehicleId)}`,
      },
    ];
    return scene;
  }

  if (name === "update_entity_nbt") {
    const tag = field(record, "tag", "nbt");
    let text = "—";
    if (tag !== undefined && tag !== null) {
      try {
        text = JSON.stringify(simplifyNbtValue(tag)).slice(0, 120);
      } catch {
        text = String(tag).slice(0, 120);
      }
    }
    const scene = emptyScene(
      "Entity NBT updated",
      "update",
      `Entity #${entityId ?? "?"} NBT data updated.`,
    );
    scene.entityId = entityId;
    scene.entityName = entityId === null ? "Entity" : `Entity #${entityId}`;
    scene.details = [{ label: "NBT", value: text }];
    return scene;
  }

  return null;
}
