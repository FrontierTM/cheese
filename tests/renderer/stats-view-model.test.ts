import { describe, expect, test } from "bun:test";
import type { PacketSummary } from "@shared/contracts/models";
import { computeCaptureStats } from "@/renderer/lib/stats";
import {
  buildStatsScopeSummary,
  buildStatsTableSummary,
  packetQueryTerm,
} from "@/renderer/lib/stats/statsViewModel";

function packet(overrides: Partial<PacketSummary>): PacketSummary {
  return {
    id: 1,
    direction: "incoming",
    state: "play",
    version: "1.20.4",
    packetId: 0x26,
    name: "keep_alive",
    provenance: { kind: "relayed" },
    length: 4,
    timestamp: 1_000,
    ...overrides,
  };
}

const PACKETS = [
  packet({ id: 1, name: "keep_alive", length: 4, timestamp: 1_000 }),
  packet({
    id: 2,
    direction: "outgoing",
    name: "chat message",
    packetId: 0x05,
    length: 8,
    timestamp: 2_000,
  }),
  packet({
    id: 3,
    version: "1.21",
    direction: "incoming",
    name: "map_chunk",
    packetId: 0x27,
    length: 100,
    timestamp: 5_000,
  }),
];
const STATS = computeCaptureStats(PACKETS);
const SINGLE_VERSION_STATS = computeCaptureStats(PACKETS.slice(0, 2));

describe("stats view model", () => {
  test("builds packet query terms with quoting only when needed", () => {
    expect(packetQueryTerm("keep_alive")).toBe("packet:keep_alive");
    expect(packetQueryTerm("chat message")).toBe('packet:"chat message"');
    expect(packetQueryTerm('say "hi"')).toBe('packet:"say \\"hi\\""');
  });

  test("summarizes filtered packet-type counts", () => {
    expect(buildStatsTableSummary(STATS, "")).toBeNull();
    expect(buildStatsTableSummary(STATS, "keep")).toEqual({ matches: 1, total: 3 });
    expect(buildStatsTableSummary(STATS, "missing")).toEqual({ matches: 0, total: 3 });
  });

  test("builds scope summary labels and window text", () => {
    const all = buildStatsScopeSummary(STATS);
    expect(all.scopeLabel).toBe("Capture");
    expect(all.versionLabel).toBe("2 Java versions");
    expect(all.summaryLine).toContain("3 packets");
    expect(all.summaryLine).toContain("2 Java versions");
    expect(all.summaryLine).not.toContain("Capture");

    const single = buildStatsScopeSummary(SINGLE_VERSION_STATS);
    expect(single.scopeLabel).toBe("Capture");
    expect(single.versionLabel).toBe("Java 1.20.4");
    expect(single.summaryLine).toContain("2 packets");
    expect(single.windowText).toMatch(/→/);
  });
});
