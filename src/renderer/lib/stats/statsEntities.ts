import type { PacketSummary } from "@shared/contracts/models";
import {
  canonicalEntityType,
  entityCategory,
  entityDisplayName,
} from "@shared/entities/entityMeta";
import type { EntityStats, EntityTypeStat, PlayerSkinStat } from "./statsTypes";

/** Packet names that can carry entity spawn/removal facts. */
const ENTITY_LIFECYCLE_PACKETS = new Set([
  "spawn_entity",
  "spawn_entity_living",
  "spawn_entity_experience_orb",
  "spawn_entity_painting",
  "spawn_entity_weather",
  "named_entity_spawn",
  "entity_destroy",
  "destroy_entity",
  "player_info",
  "player_remove",
  "respawn",
]);

interface LiveEntity {
  key: string;
  type: string;
  uuid?: string;
}

interface TypeAccumulator {
  type: string;
  spawned: number;
  alive: number;
  peakAlive: number;
  destroyed: number;
  firstTimestamp: number;
  lastTimestamp: number;
}

const EMPTY_ENTITY_STATS: EntityStats = {
  types: [],
  totalSpawns: 0,
  alive: 0,
  peakAlive: 0,
  destroyed: 0,
  unknownRemovals: 0,
  metadataOnlySkipped: 0,
  playerSkins: [],
};

function emptyEntityStats(): EntityStats {
  return { ...EMPTY_ENTITY_STATS, types: [], playerSkins: [] };
}

/**
 * Aggregate entity lifecycle facts attached to captured packets. Packets are
 * replayed in chronological order so simultaneous live counts, peaks, and
 * matched removals reflect the capture timeline accurately.
 */
export function computeEntityStats(packets: readonly PacketSummary[]): EntityStats {
  if (packets.length === 0) return emptyEntityStats();

  const ordered = packets
    .map((packet, index) => ({ packet, index }))
    .filter(
      ({ packet }) =>
        packet.entities !== undefined ||
        (packet.metadataOnly === true &&
          packet.state === "play" &&
          packet.direction === "incoming" &&
          ENTITY_LIFECYCLE_PACKETS.has(packet.name)),
    );
  if (ordered.length === 0) return emptyEntityStats();

  ordered.sort(
    (left, right) =>
      left.packet.timestamp - right.packet.timestamp ||
      left.packet.id - right.packet.id ||
      left.index - right.index,
  );

  const types = new Map<string, TypeAccumulator>();
  const playerSkins = new Map<
    string,
    Omit<PlayerSkinStat, "versions" | "firstSeenTimestamp" | "lastSeenTimestamp"> & {
      versions: Set<string>;
      firstSeenTimestamp: number;
      lastSeenTimestamp: number;
    }
  >();
  const live = new Map<string, LiveEntity>();
  const uuidAliases = new Map<string, string>();
  let aliveTotal = 0;
  let peakAlive = 0;
  let totalSpawns = 0;
  let destroyed = 0;
  let unknownRemovals = 0;
  let metadataOnlySkipped = 0;

  const getType = (type: string): TypeAccumulator => {
    let acc = types.get(type);
    if (!acc) {
      acc = {
        type,
        spawned: 0,
        alive: 0,
        peakAlive: 0,
        destroyed: 0,
        firstTimestamp: Number.POSITIVE_INFINITY,
        lastTimestamp: Number.NEGATIVE_INFINITY,
      };
      types.set(type, acc);
    }
    return acc;
  };

  const removeLive = (entity: LiveEntity, timestamp: number, countDestroyed: boolean): void => {
    live.delete(entity.key);
    if (entity.uuid) uuidAliases.delete(entity.uuid);
    aliveTotal = Math.max(0, aliveTotal - 1);
    const acc = getType(entity.type);
    acc.alive = Math.max(0, acc.alive - 1);
    if (countDestroyed) {
      acc.destroyed += 1;
      destroyed += 1;
    }
    if (timestamp > acc.lastTimestamp) acc.lastTimestamp = timestamp;
  };

  for (const { packet } of ordered) {
    if (packet.metadataOnly) {
      metadataOnlySkipped += 1;
      continue;
    }
    const info = packet.entities;
    if (!info) continue;

    for (const skin of info.playerSkins ?? []) {
      let entry = playerSkins.get(skin.uuid);
      if (!entry) {
        entry = {
          uuid: skin.uuid,
          ...(skin.name ? { name: skin.name } : {}),
          ...(skin.skinUrl ? { skinUrl: skin.skinUrl } : {}),
          ...(skin.capeUrl ? { capeUrl: skin.capeUrl } : {}),
          ...(skin.slim ? { slim: true } : {}),
          ...(skin.gamemode ? { gamemode: skin.gamemode } : {}),
          ...(skin.ping !== undefined ? { ping: skin.ping } : {}),
          versions: new Set(),
          updates: 0,
          firstSeenTimestamp: packet.timestamp,
          lastSeenTimestamp: packet.timestamp,
        };
        playerSkins.set(skin.uuid, entry);
      } else {
        if (skin.name) entry.name = skin.name;
        if (skin.skinUrl) {
          entry.skinUrl = skin.skinUrl;
          if (skin.slim) entry.slim = true;
          else delete entry.slim;
        } else if (skin.slim) {
          entry.slim = true;
        }
        if (skin.capeUrl) entry.capeUrl = skin.capeUrl;
        if (skin.gamemode) entry.gamemode = skin.gamemode;
        if (skin.ping !== undefined) entry.ping = skin.ping;
      }
      entry.updates += 1;
      entry.versions.add(packet.version);
      if (packet.timestamp < entry.firstSeenTimestamp) {
        entry.firstSeenTimestamp = packet.timestamp;
      }
      if (packet.timestamp > entry.lastSeenTimestamp) {
        entry.lastSeenTimestamp = packet.timestamp;
      }
    }

    if (info.reset) {
      for (const entity of [...live.values()]) {
        removeLive(entity, packet.timestamp, false);
      }
      live.clear();
      uuidAliases.clear();
      continue;
    }

    for (const spawn of info.spawns ?? []) {
      const type = canonicalEntityType(spawn.type) || "unknown";
      const existing = live.get(spawn.key);
      if (existing) removeLive(existing, packet.timestamp, false);

      const entity: LiveEntity = spawn.uuid
        ? { key: spawn.key, type, uuid: spawn.uuid }
        : { key: spawn.key, type };
      live.set(entity.key, entity);
      if (entity.uuid) uuidAliases.set(entity.uuid, entity.key);

      const acc = getType(type);
      acc.spawned += 1;
      acc.alive += 1;
      if (acc.alive > acc.peakAlive) acc.peakAlive = acc.alive;
      if (packet.timestamp < acc.firstTimestamp) acc.firstTimestamp = packet.timestamp;
      if (packet.timestamp > acc.lastTimestamp) acc.lastTimestamp = packet.timestamp;

      totalSpawns += 1;
      aliveTotal += 1;
      if (aliveTotal > peakAlive) peakAlive = aliveTotal;
    }

    for (const removalKey of info.removals ?? []) {
      let key = removalKey;
      if (removalKey.startsWith("p:")) {
        const uuid = removalKey.slice(2);
        key = uuidAliases.get(uuid) ?? "";
      }
      const entity = key ? live.get(key) : undefined;
      if (!entity) {
        unknownRemovals += 1;
        continue;
      }
      removeLive(entity, packet.timestamp, true);
    }
  }

  const typeStats: EntityTypeStat[] = [...types.values()]
    .filter((acc) => acc.spawned > 0 || acc.destroyed > 0)
    .map((acc) => {
      const category = entityCategory(acc.type);
      const label = entityDisplayName(acc.type);
      const firstTimestamp = Number.isFinite(acc.firstTimestamp) ? acc.firstTimestamp : 0;
      const lastTimestamp = Number.isFinite(acc.lastTimestamp) ? acc.lastTimestamp : 0;
      return {
        type: acc.type,
        label,
        category,
        spawned: acc.spawned,
        alive: acc.alive,
        peakAlive: acc.peakAlive,
        destroyed: acc.destroyed,
        spawnShare: totalSpawns > 0 ? acc.spawned / totalSpawns : 0,
        survivalRate: acc.spawned > 0 ? acc.alive / acc.spawned : 0,
        firstTimestamp,
        lastTimestamp,
      };
    })
    .sort(
      (left, right) =>
        right.spawned - left.spawned ||
        right.alive - left.alive ||
        right.peakAlive - left.peakAlive ||
        left.label.localeCompare(right.label),
    );

  const skinStats: PlayerSkinStat[] = [...playerSkins.values()]
    .map((entry) => ({
      uuid: entry.uuid,
      ...(entry.name ? { name: entry.name } : {}),
      ...(entry.skinUrl ? { skinUrl: entry.skinUrl } : {}),
      ...(entry.capeUrl ? { capeUrl: entry.capeUrl } : {}),
      ...(entry.slim ? { slim: true } : {}),
      ...(entry.gamemode ? { gamemode: entry.gamemode } : {}),
      ...(entry.ping !== undefined ? { ping: entry.ping } : {}),
      versions: [...entry.versions].sort(),
      updates: entry.updates,
      firstSeenTimestamp: entry.firstSeenTimestamp,
      lastSeenTimestamp: entry.lastSeenTimestamp,
    }))
    .sort((left, right) => {
      const leftHasUrl = left.skinUrl ? 0 : 1;
      const rightHasUrl = right.skinUrl ? 0 : 1;
      return (
        leftHasUrl - rightHasUrl || (left.name ?? left.uuid).localeCompare(right.name ?? right.uuid)
      );
    });

  return {
    types: typeStats,
    totalSpawns,
    alive: aliveTotal,
    peakAlive,
    destroyed,
    unknownRemovals,
    metadataOnlySkipped,
    playerSkins: skinStats,
  };
}
