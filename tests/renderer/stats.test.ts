import { describe, expect, test } from "bun:test";
import type { PacketSummary } from "@shared/contracts/models";
import { parseSearchQuery } from "@shared/search";
import { filterPackets } from "@/renderer/lib/packets/packets";
import {
  buildStatsReport,
  buildTimeline,
  computeCaptureStats,
  filterPacketGroups,
  nearestRankPercentile,
  SIZE_BUCKETS,
  sizeBucketIndex,
  sortPacketGroups,
  timelineBucketChoices,
  timelineBucketCount,
} from "@/renderer/lib/stats";
import {
  formatBucketWidth,
  formatBytes,
  formatCount,
  formatDuration,
  formatPacketRate,
  formatPercent,
  formatRate,
  formatShare,
} from "@/renderer/lib/text/format";

let nextId = 1;

function pkt(
  overrides: Partial<PacketSummary> &
    Pick<PacketSummary, "direction" | "name" | "length"> & { timestamp: number },
): PacketSummary {
  return {
    id: nextId++,
    sessionId: 1,
    state: "play",
    version: "1.20.4",
    packetId: 0x21,
    provenance: { kind: "relayed" },
    ...overrides,
  };
}

function resetIds(): void {
  nextId = 1;
}

describe("stats formatting helpers", () => {
  test("formats counts with separators", () => {
    expect(formatCount(0)).toBe("0");
    expect(formatCount(1284)).toBe("1,284");
    expect(formatCount(10_000)).toBe("10,000");
    expect(formatCount(Number.NaN)).toBe("—");
  });

  test("formats shares with edge cases", () => {
    expect(formatPercent(0, 100)).toBe("0%");
    expect(formatPercent(5, 0)).toBe("0%");
    expect(formatPercent(1, 1)).toBe("100%");
    expect(formatPercent(120, 120)).toBe("100%");
    expect(formatPercent(4, 438)).toBe("0.91%");
    expect(formatPercent(82, 100)).toBe("82.00%");
    expect(formatPercent(1, 100_000)).toBe("<0.01%");
    expect(formatPercent(99_999, 100_000)).toBe(">99.99%");
    expect(formatPercent(Number.NaN, 10)).toBe("0%");
    expect(formatShare(0.3411)).toBe("34.11%");
    expect(formatShare(1)).toBe("100%");
    expect(formatShare(1.2)).toBe("100%");
    expect(formatShare(0.00001)).toBe("<0.01%");
    expect(formatShare(-1)).toBe("0%");
  });

  test("formats rates, durations, and bucket widths", () => {
    expect(formatRate(0)).toBe("0 B/s");
    expect(formatRate(0.2)).toBe("<1 B/s");
    expect(formatRate(512)).toBe("512 B/s");
    expect(formatRate(59_597)).toBe("58.2 KB/s");
    expect(formatRate(1024 * 512.4)).toBe("512 KB/s");
    expect(formatRate(1024 * 1024 * 1.5)).toBe("1.50 MB/s");
    expect(formatRate(-1)).toBe("—");

    expect(formatPacketRate(0)).toBe("0/s");
    expect(formatPacketRate(0.04)).toBe("0.04/s");
    expect(formatPacketRate(4.242)).toBe("4.2/s");
    expect(formatPacketRate(1180)).toBe("1,180/s");
    expect(formatPacketRate(-1)).toBe("—");
    expect(formatPacketRate(Number.NaN)).toBe("—");

    expect(formatDuration(0)).toBe("0 ms");
    expect(formatDuration(840)).toBe("840 ms");
    expect(formatDuration(42_340)).toBe("42.3 s");
    expect(formatDuration(59_960)).toBe("1m 0s");
    expect(formatDuration(192_000)).toBe("3m 12s");
    expect(formatDuration(3_780_000)).toBe("1h 3m");

    expect(formatBucketWidth(50)).toBe("50 ms");
    expect(formatBucketWidth(1000)).toBe("1 s");
    expect(formatBucketWidth(250)).toBe("250 ms");
    expect(formatBucketWidth(120_000)).toBe("2 min");
    expect(formatBucketWidth(5_400_000)).toBe("1.5 h");

    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(1024 * 1024 - 1)).toBe("1.00 MB");
    expect(formatBytes(1024 * 1024 * 2.5)).toBe("2.50 MB");
  });
});

describe("computeCaptureStats", () => {
  test("returns a complete empty model", () => {
    const stats = computeCaptureStats([]);
    expect(stats.totalPackets).toBe(0);
    expect(stats.totalBytes).toBe(0);
    expect(stats.firstTimestamp).toBeNull();
    expect(stats.lastTimestamp).toBeNull();
    expect(stats.durationMs).toBe(0);
    expect(stats.rateWindowMs).toBe(0);
    expect(stats.avgPacketBytes).toBe(0);
    expect(stats.largestPacket).toBeNull();
    expect(stats.largestPackets).toEqual([]);
    expect(stats.sizePercentiles).toEqual({ p50: 0, p90: 0, p99: 0 });
    expect(stats.incoming.groups).toEqual([]);
    expect(stats.outgoing.groups).toEqual([]);
    expect(stats.states).toEqual([]);
    expect(stats.sessions).toEqual([]);
    expect(stats.sizeBuckets).toHaveLength(SIZE_BUCKETS.length);
    expect(stats.sizeBuckets.every((bucket) => bucket.packets === 0)).toBe(true);
  });

  test("aggregates totals, groups, shares, states, sizes, and sessions", () => {
    resetIds();
    const packets: PacketSummary[] = [
      pkt({
        direction: "incoming",
        name: "chunk_data",
        length: 4000,
        timestamp: 1000,
        packetId: 0x27,
      }),
      pkt({
        direction: "incoming",
        name: "chunk_data",
        length: 2000,
        timestamp: 1500,
        packetId: 0x27,
      }),
      pkt({
        direction: "incoming",
        name: "keep_alive",
        length: 10,
        timestamp: 2500,
        packetId: 0x26,
      }),
      pkt({
        direction: "outgoing",
        name: "player_position",
        length: 34,
        timestamp: 3000,
        sessionId: 2,
        packetId: 0x1a,
      }),
      pkt({
        direction: "outgoing",
        name: "player_position",
        length: 34,
        timestamp: 3500,
        sessionId: 2,
        packetId: 0x1a,
      }),
      pkt({
        direction: "outgoing",
        name: "player_position",
        length: 34,
        timestamp: 4000,
        sessionId: 2,
        packetId: 0x1a,
      }),
      pkt({
        direction: "outgoing",
        name: "disconnect",
        length: 50,
        timestamp: 900,
        sessionId: 3,
        state: "login",
        packetId: 0x00,
      }),
      pkt({
        direction: "incoming",
        name: "disconnect",
        length: 60,
        timestamp: 4200,
        packetId: 0x1a,
      }),
    ];

    const stats = computeCaptureStats(packets);

    expect(stats.totalPackets).toBe(8);
    expect(stats.totalBytes).toBe(6222);
    expect(stats.firstTimestamp).toBe(900);
    expect(stats.lastTimestamp).toBe(4200);
    expect(stats.durationMs).toBe(3300);
    expect(stats.rateWindowMs).toBe(3300);
    expect(stats.avgPacketsPerSecond).toBeCloseTo(8 / 3.3, 6);
    expect(stats.avgBytesPerSecond).toBeCloseTo(6222 / 3.3, 6);
    expect(stats.avgPacketBytes).toBeCloseTo(6222 / 8, 6);

    // Incoming: chunk_data ×2, keep_alive ×1, disconnect ×1.
    expect(stats.incoming.packets).toBe(4);
    expect(stats.incoming.bytes).toBe(6070);
    expect(stats.incoming.packetsShare).toBe(0.5);
    expect(stats.incoming.bytesShare).toBeCloseTo(6070 / 6222, 9);
    expect(stats.incoming.avgBytes).toBeCloseTo(6070 / 4, 6);
    expect(stats.incoming.avgBytesPerSecond).toBeCloseTo(6070 / 3.3, 6);
    expect(stats.incoming.groups.map((group) => group.name)).toEqual([
      "chunk_data",
      "disconnect",
      "keep_alive",
    ]);
    const chunk = stats.incoming.groups[0]!;
    expect(chunk.count).toBe(2);
    expect(chunk.bytes).toBe(6000);
    expect(chunk.packetId).toBe(0x27);
    expect(chunk.maxBytes).toBe(4000);
    expect(chunk.avgBytes).toBe(3000);
    expect(chunk.packetsShare).toBe(0.5);
    expect(chunk.bytesShare).toBeCloseTo(6000 / 6070, 9);
    expect(chunk.avgPacketsPerSecond).toBeCloseTo(2 / 3.3, 6);
    expect(chunk.avgBytesPerSecond).toBeCloseTo(6000 / 3.3, 6);
    expect(stats.incoming.groups[1]!.packetsShare).toBe(0.25);
    expect(stats.incoming.groups[1]!.avgPacketsPerSecond).toBeCloseTo(1 / 3.3, 6);
    expect(stats.incoming.groups[1]!.avgBytesPerSecond).toBeCloseTo(60 / 3.3, 6);
    expect(stats.incoming.groups.reduce((sum, group) => sum + group.packetsShare, 0)).toBeCloseTo(
      1,
      9,
    );
    expect(stats.incoming.groups.reduce((sum, group) => sum + group.bytesShare, 0)).toBeCloseTo(
      1,
      9,
    );

    // Outgoing: player_position ×3, login disconnect ×1.
    expect(stats.outgoing.packets).toBe(4);
    expect(stats.outgoing.bytes).toBe(152);
    expect(stats.outgoing.groups.map((group) => [group.name, group.count, group.bytes])).toEqual([
      ["player_position", 3, 102],
      ["disconnect", 1, 50],
    ]);
    expect(stats.outgoing.groups[1]!.state).toBe("login");
    expect(stats.outgoing.groups[0]!.avgPacketsPerSecond).toBeCloseTo(3 / 3.3, 6);
    expect(stats.outgoing.groups[0]!.avgBytesPerSecond).toBeCloseTo(102 / 3.3, 6);

    // States keep protocol order and skip absent states.
    expect(stats.states.map((state) => [state.state, state.packets, state.bytes])).toEqual([
      ["login", 1, 50],
      ["play", 7, 6172],
    ]);
    expect(stats.states[1]!.incomingPackets).toBe(4);
    expect(stats.states[1]!.outgoingPackets).toBe(3);
    expect(stats.states[1]!.packetsShare).toBeCloseTo(7 / 8, 9);

    // Size buckets: six packets under 64 B, two between 1–4 KB.
    const under64 = stats.sizeBuckets.find((bucket) => bucket.id === "lt64")!;
    const oneToFourKb = stats.sizeBuckets.find((bucket) => bucket.id === "1024-4096")!;
    expect(under64.packets).toBe(6);
    expect(under64.incomingPackets).toBe(2);
    expect(under64.outgoingPackets).toBe(4);
    expect(oneToFourKb.packets).toBe(2);
    expect(oneToFourKb.bytes).toBe(6000);
    expect(stats.sizeBuckets.reduce((sum, bucket) => sum + bucket.packets, 0)).toBe(8);

    // Percentiles over [10, 34, 34, 34, 50, 60, 2000, 4000].
    expect(stats.sizePercentiles).toEqual({ p50: 34, p90: 4000, p99: 4000 });

    // Largest packets: length desc, then newest, then id.
    expect(stats.largestPacket?.length).toBe(4000);
    expect(stats.largestPackets.map((packet) => packet.length)).toEqual([4000, 2000, 60, 50, 34]);
    expect(stats.largestPackets[4]!.id).toBe(6);

    // Sessions sorted by id, with top packet and duration.
    expect(stats.sessions.map((session) => session.sessionId)).toEqual([1, 2, 3]);
    const first = stats.sessions[0]!;
    expect(first.packets).toBe(4);
    expect(first.incomingPackets).toBe(4);
    expect(first.outgoingPackets).toBe(0);
    expect(first.bytes).toBe(6070);
    expect(first.durationMs).toBe(3200);
    expect(first.topPacket?.name).toBe("chunk_data");
    expect(first.topPacket?.count).toBe(2);
    expect(first.version).toBe("1.20.4");
    expect(stats.sessions[1]!.topPacket?.name).toBe("player_position");
    expect(stats.sessions[1]!.durationMs).toBe(1000);
    expect(stats.sessions[2]!.durationMs).toBe(0);
    expect(stats.sessions[2]!.topPacket?.state).toBe("login");
  });

  test("keeps same-named packets in different states as separate groups", () => {
    const packets: PacketSummary[] = [
      pkt({
        direction: "incoming",
        name: "disconnect",
        length: 20,
        timestamp: 100,
        state: "login",
        packetId: 0x00,
      }),
      pkt({
        direction: "incoming",
        name: "disconnect",
        length: 40,
        timestamp: 200,
        state: "play",
        packetId: 0x1a,
      }),
      pkt({
        direction: "incoming",
        name: "disconnect",
        length: 30,
        timestamp: 300,
        state: "play",
        packetId: 0x1a,
      }),
    ];
    const stats = computeCaptureStats(packets);
    expect(stats.incoming.groups).toHaveLength(2);
    expect(stats.incoming.groups[0]).toMatchObject({
      name: "disconnect",
      state: "play",
      packetId: 0x1a,
      count: 2,
      bytes: 70,
    });
    expect(stats.incoming.groups[1]).toMatchObject({
      name: "disconnect",
      state: "login",
      packetId: 0x00,
      count: 1,
      bytes: 20,
    });
  });

  test("accepts unsorted input and honours largestLimit", () => {
    const packets: PacketSummary[] = [
      pkt({ direction: "outgoing", name: "b", length: 20, timestamp: 3000 }),
      pkt({ direction: "incoming", name: "a", length: 10, timestamp: 1000 }),
      pkt({ direction: "incoming", name: "c", length: 30, timestamp: 2000 }),
    ];
    const stats = computeCaptureStats(packets, { largestLimit: 2 });
    expect(stats.firstTimestamp).toBe(1000);
    expect(stats.lastTimestamp).toBe(3000);
    expect(stats.durationMs).toBe(2000);
    expect(stats.largestPackets.map((packet) => packet.name)).toEqual(["c", "b"]);
    expect(stats.largestPacket?.name).toBe("c");
  });

  test("uses at least a one-second window for rate averages", () => {
    const single = computeCaptureStats([
      pkt({ direction: "incoming", name: "keep_alive", length: 10, timestamp: 5000 }),
    ]);
    expect(single.durationMs).toBe(0);
    expect(single.rateWindowMs).toBe(1000);
    expect(single.avgBytesPerSecond).toBe(10);
    expect(single.avgPacketsPerSecond).toBe(1);
    expect(single.incoming.groups[0]!.avgBytesPerSecond).toBe(10);
    expect(single.incoming.groups[0]!.avgPacketsPerSecond).toBe(1);

    const burst = computeCaptureStats([
      pkt({ direction: "incoming", name: "a", length: 100, timestamp: 0 }),
      pkt({ direction: "outgoing", name: "b", length: 300, timestamp: 150 }),
    ]);
    expect(burst.durationMs).toBe(150);
    expect(burst.rateWindowMs).toBe(1000);
    expect(burst.avgBytesPerSecond).toBe(400);
    expect(burst.avgPacketsPerSecond).toBe(2);
    expect(burst.incoming.groups[0]!.avgBytesPerSecond).toBe(100);
    expect(burst.outgoing.groups[0]!.avgBytesPerSecond).toBe(300);
  });
});

describe("packet group sorting and filtering", () => {
  const packets: PacketSummary[] = [
    pkt({ direction: "incoming", name: "zeta", length: 100, timestamp: 1, packetId: 0x05 }),
    pkt({ direction: "incoming", name: "zeta", length: 100, timestamp: 2, packetId: 0x05 }),
    pkt({ direction: "incoming", name: "alpha", length: 40, timestamp: 3, packetId: 0x0a }),
    pkt({ direction: "incoming", name: "beta", length: 20, timestamp: 4, packetId: 0x0b }),
  ];
  const { incoming } = computeCaptureStats(packets);
  const groups = incoming.groups;

  test("defaults to count descending, then bytes, then name", () => {
    expect(groups.map((group) => group.name)).toEqual(["zeta", "alpha", "beta"]);
  });

  test("sorts by every key and direction without mutating the input", () => {
    const original = groups.map((group) => group.name);
    expect(
      sortPacketGroups(groups, { key: "count", direction: "asc" }).map((group) => group.name),
    ).toEqual(["alpha", "beta", "zeta"]);
    expect(
      sortPacketGroups(groups, { key: "bytes", direction: "desc" }).map((group) => group.name),
    ).toEqual(["zeta", "alpha", "beta"]);
    expect(
      sortPacketGroups(groups, { key: "bytes", direction: "asc" }).map((group) => group.name),
    ).toEqual(["beta", "alpha", "zeta"]);
    expect(
      sortPacketGroups(groups, { key: "name", direction: "asc" }).map((group) => group.name),
    ).toEqual(["alpha", "beta", "zeta"]);
    expect(
      sortPacketGroups(groups, { key: "name", direction: "desc" }).map((group) => group.name),
    ).toEqual(["zeta", "beta", "alpha"]);
    expect(groups.map((group) => group.name)).toEqual(original);
  });

  test("filters by name, hex/decimal id, state, and direction", () => {
    expect(filterPacketGroups(groups, "").map((group) => group.name)).toEqual([
      "zeta",
      "alpha",
      "beta",
    ]);
    expect(filterPacketGroups(groups, "ZET").map((group) => group.name)).toEqual(["zeta"]);
    expect(filterPacketGroups(groups, "0x0a").map((group) => group.name)).toEqual(["alpha"]);
    expect(filterPacketGroups(groups, "0x0B").map((group) => group.name)).toEqual(["beta"]);
    expect(filterPacketGroups(groups, "10").map((group) => group.name)).toEqual(["alpha"]);
    expect(filterPacketGroups(groups, "play")).toHaveLength(3);
    expect(filterPacketGroups(groups, "incoming")).toHaveLength(3);
    expect(filterPacketGroups(groups, "outgoing")).toHaveLength(0);
    expect(filterPacketGroups(groups, "missing")).toHaveLength(0);
  });
});

describe("monitor query filtering", () => {
  const packets: PacketSummary[] = [
    pkt({ id: 1, direction: "incoming", name: "a", length: 1, timestamp: 1, sessionId: 1 }),
    pkt({ id: 2, direction: "outgoing", name: "b", length: 1, timestamp: 2, sessionId: 10 }),
    pkt({ id: 3, direction: "incoming", name: "c", length: 1, timestamp: 3, sessionId: 12 }),
    pkt({ id: 4, direction: "outgoing", name: "d", length: 1, timestamp: 4, sessionId: 2 }),
  ];

  function run(query: string, direction: "all" | "incoming" | "outgoing" = "all") {
    return filterPackets(packets, { direction, parsed: parseSearchQuery(query) }).map(
      (packet) => packet.name,
    );
  }

  test("matches session qualifiers by exact id and range", () => {
    expect(run("session:1")).toEqual(["a"]);
    expect(run("session:2")).toEqual(["d"]);
    expect(run("session:10")).toEqual(["b"]);
    expect(run("session:12")).toEqual(["c"]);
    expect(run("session:99")).toEqual([]);
    expect(run("session:1..2")).toEqual(["a", "d"]);
    expect(run("session:1,12")).toEqual(["a", "c"]);
    expect(run("session:1", "outgoing")).toEqual([]);
  });

  test("filters metadata, boolean operators, and direction together", () => {
    expect(run("")).toEqual(["a", "b", "c", "d"]);
    expect(run("", "incoming")).toEqual(["a", "c"]);
    expect(run("packet:b OR packet:d")).toEqual(["b", "d"]);
    expect(run("packet:b OR packet:d", "incoming")).toEqual([]);
    expect(run("dir:incoming -packet:a")).toEqual(["c"]);
  });

  test("content queries intersect with main-process results", () => {
    const parsed = parseSearchQuery("strings:hello");
    expect(parsed.requiresContent).toBe(true);
    const contentResults = {
      2: { id: 2, views: ["strings" as const], counts: { strings: 1, json: 0, hex: 0 } },
      4: { id: 4, views: ["strings" as const], counts: { strings: 2, json: 0, hex: 0 } },
    };
    const visible = filterPackets(packets, {
      direction: "all",
      parsed,
      contentResults,
    }).map((packet) => packet.name);
    expect(visible).toEqual(["b", "d"]);
    expect(filterPackets(packets, { direction: "incoming", parsed, contentResults })).toEqual([]);
    // While content results are still loading nothing content-only is shown.
    expect(filterPackets(packets, { direction: "all", parsed, contentResults: null })).toEqual([]);
  });
});

describe("size buckets and percentiles", () => {
  test("maps payload lengths to the right boundary bucket", () => {
    expect(SIZE_BUCKETS.map((bucket) => bucket.shortLabel)).toEqual([
      "<64 B",
      "64–255",
      "256–1K",
      "1–4K",
      "4–16K",
      "16–64K",
      "64K+",
    ]);
    expect(sizeBucketIndex(-5)).toBe(0);
    expect(sizeBucketIndex(0)).toBe(0);
    expect(sizeBucketIndex(63)).toBe(0);
    expect(sizeBucketIndex(64)).toBe(1);
    expect(sizeBucketIndex(128)).toBe(1);
    expect(sizeBucketIndex(255)).toBe(1);
    expect(sizeBucketIndex(256)).toBe(2);
    expect(sizeBucketIndex(512)).toBe(2);
    expect(sizeBucketIndex(1023)).toBe(2);
    expect(sizeBucketIndex(1024)).toBe(3);
    expect(sizeBucketIndex(4096)).toBe(4);
    expect(sizeBucketIndex(16_384)).toBe(5);
    expect(sizeBucketIndex(65_535)).toBe(5);
    expect(sizeBucketIndex(65_536)).toBe(6);
    expect(sizeBucketIndex(5_000_000)).toBe(6);
  });

  test("computes nearest-rank percentiles", () => {
    expect(nearestRankPercentile([], 0.5)).toBe(0);
    expect(nearestRankPercentile([5], 0.5)).toBe(5);
    expect(nearestRankPercentile([10, 20, 30, 40], 0.5)).toBe(20);
    expect(nearestRankPercentile([10, 20, 30, 40], 0.9)).toBe(40);
    expect(nearestRankPercentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9);
  });
});

describe("traffic timeline", () => {
  // Aligned to a whole minute so clock-aligned bucket counts are deterministic.
  const base = 1_680_000_000_000;

  function samplePackets(): PacketSummary[] {
    return [
      pkt({ direction: "incoming", name: "a", length: 100, timestamp: base }),
      pkt({ direction: "incoming", name: "b", length: 300, timestamp: base + 500 }),
      pkt({ direction: "outgoing", name: "c", length: 50, timestamp: base + 1200 }),
      pkt({ direction: "outgoing", name: "d", length: 70, timestamp: base + 12_400 }),
      pkt({ direction: "incoming", name: "e", length: 900, timestamp: base + 42_000 }),
    ];
  }

  test("chooses automatic and explicit bucket widths from the span", () => {
    const packets = samplePackets();
    const { autoBucketMs, choices } = timelineBucketChoices(packets);
    expect(autoBucketMs).toBe(1000);
    expect(choices).not.toContain(1000);
    expect(choices).toContain(500);
    expect(choices).toContain(2000);
    expect(choices).toContain(30_000);
    expect(choices).not.toContain(60_000);
    for (const choice of choices) {
      const count = timelineBucketCount(base, base + 42_000, choice);
      expect(count).toBeGreaterThanOrEqual(2);
      expect(count).toBeLessThanOrEqual(160);
    }

    expect(timelineBucketChoices([])).toEqual({ autoBucketMs: 1000, choices: [] });
  });

  test("buckets packets into aligned slices and mirrors maxima per direction", () => {
    const packets = samplePackets();
    const timeline = buildTimeline(packets);
    expect(timeline.bucketMs).toBe(1000);
    expect(timeline.autoBucketMs).toBe(1000);
    expect(timeline.start).toBe(base);
    expect(timeline.buckets).toHaveLength(43);

    const first = timeline.buckets[0]!;
    expect(first.start).toBe(base);
    expect(first.end).toBe(base + 1000);
    expect(first.incomingBytes).toBe(400);
    expect(first.incomingPackets).toBe(2);
    expect(first.outgoingBytes).toBe(0);

    expect(timeline.buckets[1]).toMatchObject({
      outgoingBytes: 50,
      outgoingPackets: 1,
      incomingBytes: 0,
    });
    expect(timeline.buckets[12]).toMatchObject({ outgoingBytes: 70, outgoingPackets: 1 });
    expect(timeline.buckets[42]).toMatchObject({
      incomingBytes: 900,
      incomingPackets: 1,
      start: base + 42_000,
    });

    expect(timeline.buckets.reduce((sum, bucket) => sum + bucket.incomingBytes, 0)).toBe(1300);
    expect(timeline.buckets.reduce((sum, bucket) => sum + bucket.outgoingBytes, 0)).toBe(120);
    expect(timeline.buckets.reduce((sum, bucket) => sum + bucket.incomingPackets, 0)).toBe(3);
    expect(timeline.buckets.reduce((sum, bucket) => sum + bucket.outgoingPackets, 0)).toBe(2);
    expect(timeline.maxIncomingBytes).toBe(900);
    expect(timeline.maxOutgoingBytes).toBe(70);
    expect(timeline.maxIncomingPackets).toBe(2);
    expect(timeline.maxOutgoingPackets).toBe(1);

    // Input order does not matter.
    const reversed = buildTimeline([...packets].reverse());
    expect(reversed.buckets).toEqual(timeline.buckets);
  });

  test("honours explicit buckets and falls back to auto for absurd widths", () => {
    const packets = samplePackets();
    const coarse = buildTimeline(packets, { bucketMs: 10_000 });
    expect(coarse.bucketMs).toBe(10_000);
    expect(coarse.buckets).toHaveLength(5);
    expect(coarse.buckets[0]!.incomingBytes).toBe(400);
    expect(coarse.buckets[0]!.outgoingBytes).toBe(50);
    expect(coarse.buckets[1]!.outgoingBytes).toBe(70);
    expect(coarse.buckets[4]!.incomingBytes).toBe(900);
    expect(coarse.buckets.reduce((sum, bucket) => sum + bucket.outgoingBytes, 0)).toBe(120);
    expect(coarse.maxIncomingBytes).toBe(900);

    const fine = buildTimeline(packets, { bucketMs: 1 });
    expect(fine.bucketMs).toBe(1000);
    expect(fine.buckets).toHaveLength(43);
  });

  test("handles empty, single-packet, and very long captures", () => {
    const empty = buildTimeline([]);
    expect(empty.buckets).toEqual([]);
    expect(empty.bucketMs).toBe(1000);
    expect(empty.maxIncomingBytes).toBe(0);

    const single = buildTimeline([
      pkt({ direction: "incoming", name: "solo", length: 7, timestamp: 1234 }),
    ]);
    expect(single.bucketMs).toBe(50);
    expect(single.buckets).toHaveLength(1);
    expect(single.start).toBe(1200);
    expect(single.buckets[0]).toMatchObject({ incomingBytes: 7, incomingPackets: 1 });

    const long = buildTimeline([
      pkt({ direction: "outgoing", name: "start", length: 10, timestamp: base }),
      pkt({
        direction: "outgoing",
        name: "end",
        length: 20,
        timestamp: base + 3 * 24 * 60 * 60 * 1000,
      }),
    ]);
    expect(long.bucketMs).toBe(7_200_000);
    expect(long.buckets.length).toBeLessThanOrEqual(48);
    expect(long.buckets.reduce((sum, bucket) => sum + bucket.outgoingBytes, 0)).toBe(30);
  });
});

describe("buildStatsReport", () => {
  test("renders a deterministic Markdown summary", () => {
    resetIds();
    const stats = computeCaptureStats([
      pkt({
        direction: "incoming",
        name: "keep_alive",
        length: 10,
        timestamp: 0,
        sessionId: 1,
        packetId: 0x21,
      }),
      pkt({
        direction: "outgoing",
        name: "player_position",
        length: 30,
        timestamp: 1000,
        sessionId: 1,
        packetId: 0x1a,
      }),
    ]);
    const report = buildStatsReport(stats, {
      scopeLabel: "All sessions",
      generatedAt: 0,
    });

    expect(report).toContain("# Cheese traffic stats");
    expect(report).toContain("- Scope: All sessions");
    expect(report).toContain("- Generated: 1970-01-01T00:00:00.000Z");
    expect(report).toContain("- Totals: 2 packets · 40 B · Java 1.20.4");
    expect(report).toContain("- Packets: 2 — incoming 1 (50.00%), outgoing 1 (50.00%)");
    expect(report).toContain("- Bandwidth: 40 B — incoming 10 B (25.00%), outgoing 30 B (75.00%)");
    expect(report).toContain("- Average rate: 40 B/s · 2.0 packets/s over a 1.0 s window");
    expect(report).toContain("- Average packet size: 20 B");
    expect(report).toContain("- Packet size: median 10 B · p90 30 B · p99 30 B");
    expect(report).toContain(
      "- Largest packet: player_position · 30 B · Client → Server · packet #2",
    );
    expect(report).toContain("| Play | 2 | 100% | 40 B | 100% |");
    expect(report).toContain("## Server → Client (incoming)");
    expect(report).toContain(
      "| Packet | ID | Count | Count/s | Share | Bandwidth | Bandwidth/s | Share | Avg size |",
    );
    expect(report).toContain("| **Total** | | 1 | 1.0/s | 100% | 10 B | 10 B/s | 100% | 10 B |");
    expect(report).toContain(
      "| keep_alive | 0x21 | 1 | 1.0/s | 100% | 10 B | 10 B/s | 100% | 10 B |",
    );
    expect(report).toContain("## Client → Server (outgoing)");
    expect(report).toContain(
      "| player_position | 0x1A | 1 | 1.0/s | 100% | 30 B | 30 B/s | 100% | 30 B |",
    );
    expect(report).toContain(
      "| 1 | 1.20.4 | 2 | 40 B | 100% | 1.0 s | player_position ×1 (Client → Server) |",
    );
    expect(report.endsWith("\n")).toBe(true);
  });

  test("escapes table separators in packet names and handles empty captures", () => {
    const stats = computeCaptureStats([
      pkt({ direction: "incoming", name: "odd|name", length: 5, timestamp: 10 }),
    ]);
    const report = buildStatsReport(stats, { generatedAt: 0 });
    expect(report).toContain("odd\\|name");
    expect(report).toContain("- Scope: All sessions");

    const empty = buildStatsReport(computeCaptureStats([]), { generatedAt: 0 });
    expect(empty).toContain("- Capture window: empty");
    expect(empty).toContain("- Totals: 0 packets · 0 B");
    expect(empty).not.toContain("## Protocol states");
    expect(empty).not.toContain("## Sessions");
  });
});
