import type {
  PacketDirection,
  PacketPlayerSkin,
  PacketSummary,
  ProtocolState,
} from "@shared/contracts/models";

export interface PacketGroupStat {
  /** Aggregation key (`state` + `name`). */
  key: string;
  name: string;
  direction: PacketDirection;
  state: ProtocolState;
  /** Packet id of the first packet seen in this group. */
  packetId: number;
  count: number;
  bytes: number;
  /** Share of this direction's packets (0–1). */
  packetsShare: number;
  /** Share of this direction's bytes (0–1). */
  bytesShare: number;
  avgBytes: number;
  maxBytes: number;
  /** Average packets per second for this group over the capture's rate window. */
  avgPacketsPerSecond: number;
  /** Average payload bytes per second for this group over the capture's rate window. */
  avgBytesPerSecond: number;
}

export type PacketGroupSortKey = "name" | "count" | "bytes";
export type SortDirection = "asc" | "desc";

export interface PacketGroupSort {
  key: PacketGroupSortKey;
  direction: SortDirection;
}

export const DEFAULT_PACKET_GROUP_SORT: PacketGroupSort = { key: "count", direction: "desc" };

export interface DirectionStats {
  direction: PacketDirection;
  packets: number;
  bytes: number;
  /** Share of the capture's packets (0–1). */
  packetsShare: number;
  /** Share of the capture's bytes (0–1). */
  bytesShare: number;
  avgBytes: number;
  avgPacketsPerSecond: number;
  avgBytesPerSecond: number;
  /** Packet groups sorted by count (desc), then bytes (desc), then name. */
  groups: PacketGroupStat[];
}

export interface StateStat {
  state: ProtocolState;
  label: string;
  packets: number;
  bytes: number;
  incomingPackets: number;
  outgoingPackets: number;
  incomingBytes: number;
  outgoingBytes: number;
  packetsShare: number;
  bytesShare: number;
}

export interface SizeBucketStat {
  id: string;
  /** Full bucket label, e.g. `64–127 B`. */
  label: string;
  /** Compact axis label, e.g. `64–127`. */
  shortLabel: string;
  minBytes: number;
  /** Exclusive upper bound; `Infinity` for the last bucket. */
  maxBytes: number;
  packets: number;
  incomingPackets: number;
  outgoingPackets: number;
  bytes: number;
  incomingBytes: number;
  outgoingBytes: number;
  packetsShare: number;
  bytesShare: number;
}

export interface SessionTopPacket {
  name: string;
  direction: PacketDirection;
  state: ProtocolState;
  packetId: number;
  count: number;
  bytes: number;
}

export interface SessionStat {
  sessionId: number;
  version: string;
  packets: number;
  incomingPackets: number;
  outgoingPackets: number;
  bytes: number;
  incomingBytes: number;
  outgoingBytes: number;
  packetsShare: number;
  bytesShare: number;
  firstTimestamp: number;
  lastTimestamp: number;
  durationMs: number;
  /** Most frequent packet in the session (ties: bytes desc, name asc). */
  topPacket: SessionTopPacket | null;
}

export interface SizePercentiles {
  p50: number;
  p90: number;
  p99: number;
}

export interface EntityTypeStat {
  /** Canonical entity type identifier (for example `zombie`). */
  type: string;
  /** Human display label derived from the type identifier. */
  label: string;
  /** Coarse category group used for grouping and fallback icons. */
  category: string;
  /** Total spawn events observed in scope. */
  spawned: number;
  /** Entities of this type alive when the capture ended. */
  alive: number;
  /** Highest number of simultaneous live entities of this type. */
  peakAlive: number;
  /** Removal events matching a live entity of this type. */
  destroyed: number;
  /** Share of all entity spawn events (0–1). */
  spawnShare: number;
  /** Share of spawns still alive at the end of the capture (0–1). */
  survivalRate: number;
  /** Number of sessions where this type spawned. */
  sessions: number;
  firstTimestamp: number;
  lastTimestamp: number;
}

export interface PlayerSkinStat extends PacketPlayerSkin {
  /** Session IDs where this player profile was captured. */
  sessions: number[];
  /** Java versions whose player-info packets carried this profile. */
  versions: string[];
  /** Number of profile packets seen for this player. */
  updates: number;
  firstSeenTimestamp: number;
  lastSeenTimestamp: number;
}

export interface EntityStats {
  /** Types sorted by spawn count, then alive, then label. */
  types: EntityTypeStat[];
  totalSpawns: number;
  /** Live entities at the end of the capture across all sessions. */
  alive: number;
  /** Highest number of simultaneously live entities across sessions. */
  peakAlive: number;
  /** Removal events that matched a previously spawned entity. */
  destroyed: number;
  /** Removal events that referenced an entity that was never spawned. */
  unknownRemovals: number;
  /** Entity lifecycle packets skipped because only metadata was kept. */
  metadataOnlySkipped: number;
  /** Sessions with at least one entity spawn. */
  trackedSessions: number;
  /** Player profile skins captured from player-info / 1.7 spawn packets. */
  playerSkins: PlayerSkinStat[];
}

export interface CaptureStats {
  totalPackets: number;
  totalBytes: number;
  incoming: DirectionStats;
  outgoing: DirectionStats;
  firstTimestamp: number | null;
  lastTimestamp: number | null;
  /** Raw span from the first to the last packet (0 for a single instant). */
  durationMs: number;
  /** Minimum window used for rate averages (at least one second). */
  rateWindowMs: number;
  avgPacketsPerSecond: number;
  avgBytesPerSecond: number;
  avgPacketBytes: number;
  largestPacket: PacketSummary | null;
  /** Largest packets by payload length (ties: newest first, then id). */
  largestPackets: PacketSummary[];
  sizePercentiles: SizePercentiles;
  /** Only states with at least one packet, in protocol order. */
  states: StateStat[];
  /** Always every size bucket, including empty ones. */
  sizeBuckets: SizeBucketStat[];
  /** Sessions sorted by id ascending. */
  sessions: SessionStat[];
  /** Entity spawn/removal statistics from play-state capture packets. */
  entities: EntityStats;
}

export interface ComputeStatsOptions {
  /** How many entries `largestPackets` keeps. Defaults to 5. */
  largestLimit?: number;
}
