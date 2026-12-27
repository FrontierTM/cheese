import type { PacketDirection, PacketSummary, ProtocolState } from "@shared/contracts/models";
import { PROTOCOL_STATES, stateLabel } from "@/renderer/lib/packets/protocol";
import { nearestRankPercentile, SIZE_BUCKETS, sizeBucketIndex } from "./statsBuckets";
import { computeEntityStats } from "./statsEntities";
import { sortPacketGroups } from "./statsGroups";
import {
  type CaptureStats,
  type ComputeStatsOptions,
  DEFAULT_PACKET_GROUP_SORT,
  type DirectionStats,
  type PacketGroupStat,
  type SessionStat,
  type SessionTopPacket,
  type SizeBucketStat,
  type SizePercentiles,
  type StateStat,
} from "./statsTypes";

export * from "./statsBuckets";
export * from "./statsGroups";

const DEFAULT_LARGEST_LIMIT = 5;

interface DirectionTotals {
  packets: number;
  bytes: number;
}

interface GroupAccumulator {
  key: string;
  name: string;
  direction: PacketDirection;
  state: ProtocolState;
  packetId: number;
  count: number;
  bytes: number;
  maxBytes: number;
}

interface StateAccumulator {
  packets: number;
  bytes: number;
  incomingPackets: number;
  outgoingPackets: number;
  incomingBytes: number;
  outgoingBytes: number;
}

interface SessionGroupAccumulator {
  name: string;
  direction: PacketDirection;
  state: ProtocolState;
  packetId: number;
  count: number;
  bytes: number;
}

interface SessionAccumulator {
  sessionId: number;
  version: string;
  packets: number;
  incomingPackets: number;
  outgoingPackets: number;
  bytes: number;
  incomingBytes: number;
  outgoingBytes: number;
  firstTimestamp: number;
  lastTimestamp: number;
  groups: Map<string, SessionGroupAccumulator>;
}

function averagePerSecond(total: number, windowSeconds: number): number {
  return windowSeconds > 0 ? total / windowSeconds : 0;
}

function buildDirectionStats(
  direction: PacketDirection,
  totals: DirectionTotals,
  totalPackets: number,
  totalBytes: number,
  rateWindowSeconds: number,
  groupsByKey: Map<string, GroupAccumulator>,
): DirectionStats {
  const groups: PacketGroupStat[] = [...groupsByKey.values()].map((group) => ({
    key: group.key,
    name: group.name,
    direction: group.direction,
    state: group.state,
    packetId: group.packetId,
    count: group.count,
    bytes: group.bytes,
    packetsShare: totals.packets > 0 ? group.count / totals.packets : 0,
    bytesShare: totals.bytes > 0 ? group.bytes / totals.bytes : 0,
    avgBytes: group.count > 0 ? group.bytes / group.count : 0,
    maxBytes: group.maxBytes,
    avgPacketsPerSecond: averagePerSecond(group.count, rateWindowSeconds),
    avgBytesPerSecond: averagePerSecond(group.bytes, rateWindowSeconds),
  }));
  return {
    direction,
    packets: totals.packets,
    bytes: totals.bytes,
    packetsShare: totalPackets > 0 ? totals.packets / totalPackets : 0,
    bytesShare: totalBytes > 0 ? totals.bytes / totalBytes : 0,
    avgBytes: totals.packets > 0 ? totals.bytes / totals.packets : 0,
    avgPacketsPerSecond: averagePerSecond(totals.packets, rateWindowSeconds),
    avgBytesPerSecond: averagePerSecond(totals.bytes, rateWindowSeconds),
    groups: sortPacketGroups(groups, DEFAULT_PACKET_GROUP_SORT),
  };
}

/**
 * Aggregate captured packet summaries into totals, per-direction packet
 * breakdowns, protocol-state and size distributions, sessions, and rates.
 * Percentages inside a direction's groups share that direction's totals.
 */
export function computeCaptureStats(
  packets: readonly PacketSummary[],
  options: ComputeStatsOptions = {},
): CaptureStats {
  const largestLimit = Math.max(0, Math.trunc(options.largestLimit ?? DEFAULT_LARGEST_LIMIT));
  const totalPackets = packets.length;

  let totalBytes = 0;
  let firstTimestamp: number | null = null;
  let lastTimestamp: number | null = null;

  const incomingTotals: DirectionTotals = { packets: 0, bytes: 0 };
  const outgoingTotals: DirectionTotals = { packets: 0, bytes: 0 };
  const incomingGroups = new Map<string, GroupAccumulator>();
  const outgoingGroups = new Map<string, GroupAccumulator>();
  const states = new Map<ProtocolState, StateAccumulator>();
  const bucketTotals = SIZE_BUCKETS.map(() => ({
    packets: 0,
    incomingPackets: 0,
    outgoingPackets: 0,
    bytes: 0,
    incomingBytes: 0,
    outgoingBytes: 0,
  }));
  const sessions = new Map<number, SessionAccumulator>();
  const lengths: number[] = new Array(totalPackets);

  for (let index = 0; index < totalPackets; index += 1) {
    const packet = packets[index]!;
    const { direction, state, name, length } = packet;

    totalBytes += length;
    lengths[index] = length;
    if (firstTimestamp === null || packet.timestamp < firstTimestamp) {
      firstTimestamp = packet.timestamp;
    }
    if (lastTimestamp === null || packet.timestamp > lastTimestamp) {
      lastTimestamp = packet.timestamp;
    }

    const directionTotals = direction === "incoming" ? incomingTotals : outgoingTotals;
    directionTotals.packets += 1;
    directionTotals.bytes += length;

    const groups = direction === "incoming" ? incomingGroups : outgoingGroups;
    const groupKey = `${state}\u0000${name}`;
    let group = groups.get(groupKey);
    if (!group) {
      group = {
        key: groupKey,
        name,
        direction,
        state,
        packetId: packet.packetId,
        count: 0,
        bytes: 0,
        maxBytes: 0,
      };
      groups.set(groupKey, group);
    }
    group.count += 1;
    group.bytes += length;
    if (length > group.maxBytes) group.maxBytes = length;

    let stateAcc = states.get(state);
    if (!stateAcc) {
      stateAcc = {
        packets: 0,
        bytes: 0,
        incomingPackets: 0,
        outgoingPackets: 0,
        incomingBytes: 0,
        outgoingBytes: 0,
      };
      states.set(state, stateAcc);
    }
    stateAcc.packets += 1;
    stateAcc.bytes += length;

    const bucket = bucketTotals[sizeBucketIndex(length)]!;
    bucket.packets += 1;
    bucket.bytes += length;

    let session = sessions.get(packet.sessionId);
    if (!session) {
      session = {
        sessionId: packet.sessionId,
        version: packet.version,
        packets: 0,
        incomingPackets: 0,
        outgoingPackets: 0,
        bytes: 0,
        incomingBytes: 0,
        outgoingBytes: 0,
        firstTimestamp: packet.timestamp,
        lastTimestamp: packet.timestamp,
        groups: new Map(),
      };
      sessions.set(packet.sessionId, session);
    }
    session.packets += 1;
    session.bytes += length;
    if (packet.timestamp < session.firstTimestamp) session.firstTimestamp = packet.timestamp;
    if (packet.timestamp > session.lastTimestamp) session.lastTimestamp = packet.timestamp;

    if (direction === "incoming") {
      stateAcc.incomingPackets += 1;
      stateAcc.incomingBytes += length;
      bucket.incomingPackets += 1;
      bucket.incomingBytes += length;
      session.incomingPackets += 1;
      session.incomingBytes += length;
    } else {
      stateAcc.outgoingPackets += 1;
      stateAcc.outgoingBytes += length;
      bucket.outgoingPackets += 1;
      bucket.outgoingBytes += length;
      session.outgoingPackets += 1;
      session.outgoingBytes += length;
    }

    const sessionGroupKey = `${direction}\u0000${state}\u0000${name}`;
    let sessionGroup = session.groups.get(sessionGroupKey);
    if (!sessionGroup) {
      sessionGroup = {
        name,
        direction,
        state,
        packetId: packet.packetId,
        count: 0,
        bytes: 0,
      };
      session.groups.set(sessionGroupKey, sessionGroup);
    }
    sessionGroup.count += 1;
    sessionGroup.bytes += length;
  }

  const durationMs =
    firstTimestamp !== null && lastTimestamp !== null
      ? Math.max(0, lastTimestamp - firstTimestamp)
      : 0;
  const rateWindowMs = totalPackets > 0 ? Math.max(durationMs, 1000) : 0;
  const rateWindowSeconds = rateWindowMs / 1000;

  const sortedLengths = [...lengths].sort((a, b) => a - b);
  const sizePercentiles: SizePercentiles = {
    p50: nearestRankPercentile(sortedLengths, 0.5),
    p90: nearestRankPercentile(sortedLengths, 0.9),
    p99: nearestRankPercentile(sortedLengths, 0.99),
  };

  const sortedBySize = [...packets].sort(
    (left, right) =>
      right.length - left.length || right.timestamp - left.timestamp || right.id - left.id,
  );
  const largestPacket = sortedBySize[0] ?? null;
  const largestPackets = sortedBySize.slice(0, largestLimit);

  const stateStats: StateStat[] = [];
  for (const state of PROTOCOL_STATES) {
    const acc = states.get(state);
    if (!acc || acc.packets === 0) continue;
    stateStats.push({
      state,
      label: stateLabel(state),
      packets: acc.packets,
      bytes: acc.bytes,
      incomingPackets: acc.incomingPackets,
      outgoingPackets: acc.outgoingPackets,
      incomingBytes: acc.incomingBytes,
      outgoingBytes: acc.outgoingBytes,
      packetsShare: totalPackets > 0 ? acc.packets / totalPackets : 0,
      bytesShare: totalBytes > 0 ? acc.bytes / totalBytes : 0,
    });
  }

  const sizeBuckets: SizeBucketStat[] = SIZE_BUCKETS.map((definition, index) => {
    const acc = bucketTotals[index]!;
    return {
      ...definition,
      packets: acc.packets,
      incomingPackets: acc.incomingPackets,
      outgoingPackets: acc.outgoingPackets,
      bytes: acc.bytes,
      incomingBytes: acc.incomingBytes,
      outgoingBytes: acc.outgoingBytes,
      packetsShare: totalPackets > 0 ? acc.packets / totalPackets : 0,
      bytesShare: totalBytes > 0 ? acc.bytes / totalBytes : 0,
    };
  });

  const sessionStats: SessionStat[] = [...sessions.values()]
    .sort((a, b) => a.sessionId - b.sessionId)
    .map((session) => {
      let top: SessionTopPacket | null = null;
      for (const group of session.groups.values()) {
        if (
          !top ||
          group.count > top.count ||
          (group.count === top.count && group.bytes > top.bytes) ||
          (group.count === top.count && group.bytes === top.bytes && group.name < top.name)
        ) {
          top = {
            name: group.name,
            direction: group.direction,
            state: group.state,
            packetId: group.packetId,
            count: group.count,
            bytes: group.bytes,
          };
        }
      }
      return {
        sessionId: session.sessionId,
        version: session.version,
        packets: session.packets,
        incomingPackets: session.incomingPackets,
        outgoingPackets: session.outgoingPackets,
        bytes: session.bytes,
        incomingBytes: session.incomingBytes,
        outgoingBytes: session.outgoingBytes,
        packetsShare: totalPackets > 0 ? session.packets / totalPackets : 0,
        bytesShare: totalBytes > 0 ? session.bytes / totalBytes : 0,
        firstTimestamp: session.firstTimestamp,
        lastTimestamp: session.lastTimestamp,
        durationMs: Math.max(0, session.lastTimestamp - session.firstTimestamp),
        topPacket: top,
      };
    });

  return {
    totalPackets,
    totalBytes,
    incoming: buildDirectionStats(
      "incoming",
      incomingTotals,
      totalPackets,
      totalBytes,
      rateWindowSeconds,
      incomingGroups,
    ),
    outgoing: buildDirectionStats(
      "outgoing",
      outgoingTotals,
      totalPackets,
      totalBytes,
      rateWindowSeconds,
      outgoingGroups,
    ),
    firstTimestamp,
    lastTimestamp,
    durationMs,
    rateWindowMs,
    avgPacketsPerSecond: averagePerSecond(totalPackets, rateWindowSeconds),
    avgBytesPerSecond: averagePerSecond(totalBytes, rateWindowSeconds),
    avgPacketBytes: totalPackets > 0 ? totalBytes / totalPackets : 0,
    largestPacket,
    largestPackets,
    sizePercentiles,
    states: stateStats,
    sizeBuckets,
    sessions: sessionStats,
    entities: computeEntityStats(packets),
  };
}
