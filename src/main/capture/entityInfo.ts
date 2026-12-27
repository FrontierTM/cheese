import type {
  PacketDirection,
  PacketEntityInfo,
  PacketEntitySpawn,
  PacketPlayerSkin,
  ProtocolState,
} from "@shared/contracts/models";
import { canonicalEntityType } from "@shared/entities/entityMeta";
import { loadVersionData } from "@/main/protocol/catalog";
import {
  type EntityRegistry,
  entityObjectRegistryPack,
  entityRegistryPack,
} from "@/main/protocol/generated/entityRegistry";

export interface EntityPacketInput {
  version: string;
  state: ProtocolState;
  direction: PacketDirection;
  name: string;
  data: unknown;
}

interface ResolvedRegistries {
  ids: EntityRegistry | undefined;
  objects: EntityRegistry | undefined;
}

const registryCache = new Map<string, ResolvedRegistries>();

function resolveFromPack(
  pack: Record<string, EntityRegistry>,
  version: string,
): EntityRegistry | undefined {
  const direct = pack[version];
  if (direct) return direct;
  try {
    const versionData = loadVersionData(version).version;
    for (const candidate of [versionData.majorVersion, versionData.minecraftVersion]) {
      if (!candidate) continue;
      const match = pack[candidate];
      if (match) return match;
    }
  } catch {
    // Unknown version label: no registry available for numeric ids.
  }
  return undefined;
}

function resolveRegistries(version: string): ResolvedRegistries {
  const cached = registryCache.get(version);
  if (cached) return cached;
  const resolved: ResolvedRegistries = {
    ids: resolveFromPack(entityRegistryPack, version),
    objects: resolveFromPack(entityObjectRegistryPack, version),
  };
  registryCache.set(version, resolved);
  return resolved;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function toNumericId(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return null;
}

function entityKey(id: number): string {
  return `e:${id}`;
}

function playerKey(uuid: string): string {
  return `p:${uuid}`;
}

function normalizeUuid(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 ? normalized : undefined;
}

function resolveType(registry: EntityRegistry | undefined, rawType: unknown): string | null {
  if (!registry) return null;
  const numeric = toNumericId(rawType);
  if (numeric === null) return null;
  const name = registry[String(numeric)];
  if (!name) return null;
  return canonicalEntityType(name) || null;
}

function spawn(key: string, type: string, uuid?: string): PacketEntityInfo {
  const entry: PacketEntitySpawn = uuid ? { key, type, uuid } : { key, type };
  return { spawns: [entry] };
}

const SKIN_HOSTS = new Set(["textures.minecraft.net", "textures.mojang.com"]);

/** Accept only Mozilla/Mojang skin texture URLs, normalised to HTTPS. */
function normalizeSkinUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    if (url.username || url.password) return undefined;
    if (!SKIN_HOSTS.has(url.hostname.toLowerCase())) return undefined;
    return `https://${url.hostname.toLowerCase()}${url.pathname}${url.search}`;
  } catch {
    return undefined;
  }
}

const GAMEMODE_NAMES = ["Survival", "Creative", "Adventure", "Spectator"] as const;

function parseTextureProperties(properties: unknown): {
  skinUrl?: string;
  capeUrl?: string;
  slim?: boolean;
} {
  if (!Array.isArray(properties)) return {};
  for (const item of properties) {
    const property = asRecord(item);
    if (!property) continue;
    const name = property.name;
    if (typeof name !== "string" || name.toLowerCase() !== "textures") continue;
    const value = property.value;
    if (typeof value !== "string" || !value.trim()) continue;
    try {
      const decoded = Buffer.from(value, "base64").toString("utf8");
      const parsed = asRecord(JSON.parse(decoded) as unknown);
      const textures = asRecord(parsed?.textures);
      const skin = asRecord(textures?.SKIN ?? textures?.skin);
      const cape = asRecord(textures?.CAPE ?? textures?.cape);
      const url = normalizeSkinUrl(skin?.url);
      const capeUrl = normalizeSkinUrl(cape?.url);
      const metadata = asRecord(skin?.metadata);
      const slim = metadata?.model === "slim";
      if (url || capeUrl || slim) {
        return {
          ...(url ? { skinUrl: url } : {}),
          ...(capeUrl ? { capeUrl } : {}),
          ...(slim ? { slim: true } : {}),
        };
      }
    } catch {
      // Malformed texture property: ignore this entry and keep scanning.
    }
  }
  return {};
}

function readGamemode(value: unknown): string | undefined {
  const numeric = toNumericId(value);
  if (numeric === null || numeric < 0 || numeric >= GAMEMODE_NAMES.length) return undefined;
  return GAMEMODE_NAMES[numeric];
}

function readPing(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.round(value);
  }
  if (typeof value === "bigint" && value >= 0n) return Number(value);
  return undefined;
}

function makePlayerSkin(
  rawUuid: unknown,
  rawName: unknown,
  properties: unknown,
): PacketPlayerSkin | null {
  const uuid = normalizeUuid(rawUuid);
  if (!uuid) return null;
  const name = typeof rawName === "string" && rawName.trim() ? rawName.trim() : undefined;
  const texture = parseTextureProperties(properties);
  return {
    uuid,
    ...(name ? { name } : {}),
    ...(texture.skinUrl ? { skinUrl: texture.skinUrl } : {}),
    ...(texture.capeUrl ? { capeUrl: texture.capeUrl } : {}),
    ...(texture.slim ? { slim: true } : {}),
  };
}

function collectPlayerSkins(value: unknown): PacketPlayerSkin[] {
  const record = asRecord(value);
  const list = record?.data;
  if (!Array.isArray(list)) return [];
  const skins: PacketPlayerSkin[] = [];
  for (const item of list) {
    const entry = asRecord(item);
    if (!entry) continue;
    const profile = asRecord(entry.player);
    const source = profile ?? entry;
    const uuid = entry.uuid ?? source.uuid ?? source.id;
    const name = source.name ?? entry.name;
    const properties = source.properties ?? entry.properties;
    const skin = makePlayerSkin(uuid, name, properties);
    if (!skin) continue;
    const gamemode = readGamemode(entry.gamemode ?? source.gamemode);
    const ping = readPing(entry.ping ?? entry.latency ?? source.ping ?? source.latency);
    if (gamemode) skin.gamemode = gamemode;
    if (ping !== undefined) skin.ping = ping;
    skins.push(skin);
  }
  return skins;
}

function isPlayerInfoUpdateAction(action: unknown): boolean {
  if (action === "add_player" || action === "update_game_mode" || action === "update_latency") {
    return true;
  }
  if (typeof action === "number") return (action & 0b10101) !== 0;
  const record = asRecord(action);
  if (!record) return false;
  if (
    record.add_player === true ||
    record.update_game_mode === true ||
    record.update_latency === true
  ) {
    return true;
  }
  const raw = record._value;
  return typeof raw === "number" && (raw & 0b10101) !== 0;
}

function withPlayerSkins(
  info: PacketEntityInfo | undefined,
  skins: PacketPlayerSkin[],
): PacketEntityInfo | undefined {
  if (skins.length === 0) return info;
  return { ...(info ?? {}), playerSkins: skins };
}

function collectUuidRemovals(value: unknown, field: string): PacketEntityInfo | undefined {
  const record = asRecord(value);
  const list = record?.[field];
  if (!Array.isArray(list)) return undefined;
  const removals: string[] = [];
  for (const item of list) {
    const itemRecord = asRecord(item);
    const uuid = normalizeUuid(itemRecord ? itemRecord.uuid : item);
    if (uuid) removals.push(playerKey(uuid));
  }
  return removals.length > 0 ? { removals } : undefined;
}

function collectEntityIdRemovals(value: unknown): PacketEntityInfo | undefined {
  const record = asRecord(value);
  const list = record?.entityIds;
  if (!Array.isArray(list)) return undefined;
  const removals: string[] = [];
  for (const item of list) {
    const id = toNumericId(item);
    if (id !== null) removals.push(entityKey(id));
  }
  return removals.length > 0 ? { removals } : undefined;
}

/**
 * Extract entity spawn/removal facts from a decoded play-state packet. Numeric
 * entity type ids are resolved through the captured version's generated id ->
 * name registry. Returns undefined for packets without entity lifecycle data.
 */
export function extractPacketEntityInfo(input: EntityPacketInput): PacketEntityInfo | undefined {
  if (input.state !== "play" || input.direction !== "incoming") return undefined;
  const data = asRecord(input.data);
  if (!data) return undefined;

  switch (input.name) {
    case "spawn_entity_living":
    case "spawn_entity": {
      const id = toNumericId(data.entityId);
      if (id === null) return undefined;
      const registries = resolveRegistries(input.version);
      // Legacy versions (1.7-1.13) use a separate object-type id space for
      // spawn_entity; 1.14+ shares the unified entity registry.
      const registry =
        input.name === "spawn_entity" && registries.objects ? registries.objects : registries.ids;
      const type = resolveType(registry, data.type);
      if (!type) return undefined;
      const uuid = type === "player" ? normalizeUuid(data.objectUUID) : undefined;
      return spawn(entityKey(id), type, uuid);
    }
    case "named_entity_spawn": {
      const id = toNumericId(data.entityId);
      if (id === null) return undefined;
      const uuid = normalizeUuid(data.playerUUID);
      // 1.7 named_entity_spawn carries the profile properties (including the
      // skin texture) directly in its `data` array; 1.8+ uses player_info.
      const hasProfile = data.data !== undefined || typeof data.playerName === "string";
      const skin = hasProfile ? makePlayerSkin(data.playerUUID, data.playerName, data.data) : null;
      return withPlayerSkins(spawn(entityKey(id), "player", uuid), skin ? [skin] : []);
    }
    case "spawn_entity_experience_orb": {
      const id = toNumericId(data.entityId);
      if (id === null) return undefined;
      return spawn(entityKey(id), "experience_orb");
    }
    case "spawn_entity_painting": {
      const id = toNumericId(data.entityId);
      if (id === null) return undefined;
      return spawn(entityKey(id), "painting");
    }
    case "spawn_entity_weather": {
      const id = toNumericId(data.entityId);
      if (id === null) return undefined;
      return spawn(entityKey(id), "lightning_bolt");
    }
    case "entity_destroy":
      return collectEntityIdRemovals(data);
    case "destroy_entity": {
      const id = toNumericId(data.entityId);
      return id === null ? undefined : { removals: [entityKey(id)] };
    }
    case "player_info": {
      if (data.action === "remove_player") {
        return collectUuidRemovals(data, "data");
      }
      if (!isPlayerInfoUpdateAction(data.action)) return undefined;
      return withPlayerSkins(undefined, collectPlayerSkins(data));
    }
    case "player_remove":
      return collectUuidRemovals(data, "players");
    case "respawn":
      return { reset: true };
    default:
      return undefined;
  }
}
