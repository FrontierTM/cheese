import { describe, expect, test } from "bun:test";
import type { PacketSummary } from "@shared/contracts/models";
import { computeCaptureStats } from "@/renderer/lib/stats";
import {
  buildStatsScopeOptions,
  buildStatsScopeSummary,
  buildStatsTableSummary,
  packetQueryTerm,
  resolveStatsScope,
} from "@/renderer/lib/stats/statsViewModel";

function packet(overrides: Partial<PacketSummary>): PacketSummary {
  return {
    id: 1,
    sessionId: 1,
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
  packet({ id: 1, sessionId: 1, name: "keep_alive", length: 4, timestamp: 1_000 }),
  packet({
    id: 2,
    sessionId: 1,
    direction: "outgoing",
    name: "chat message",
    packetId: 0x05,
    length: 8,
    timestamp: 2_000,
  }),
  packet({
    id: 3,
    sessionId: 2,
    version: "1.21",
    direction: "incoming",
    name: "map_chunk",
    packetId: 0x27,
    length: 100,
    timestamp: 5_000,
  }),
];
const STATS = computeCaptureStats(PACKETS);
const SESSION_ONE_STATS = computeCaptureStats(PACKETS.filter((entry) => entry.sessionId === 1));

describe("stats view model", () => {
  test("builds packet query terms with quoting only when needed", () => {
    expect(packetQueryTerm("keep_alive")).toBe("packet:keep_alive");
    expect(packetQueryTerm("chat message")).toBe('packet:"chat message"');
    expect(packetQueryTerm('say "hi"')).toBe('packet:"say \\"hi\\""');
  });

  test("resolves missing sessions back to all", () => {
    expect(resolveStatsScope("all", STATS)).toBe("all");
    expect(resolveStatsScope(2, STATS)).toBe(2);
    expect(resolveStatsScope(99, STATS)).toBe("all");
  });

  test("summarizes filtered packet-type counts", () => {
    expect(buildStatsTableSummary(STATS, "")).toBeNull();
    expect(buildStatsTableSummary(STATS, "keep")).toEqual({ matches: 1, total: 3 });
    expect(buildStatsTableSummary(STATS, "missing")).toEqual({ matches: 0, total: 3 });
  });

  test("builds scope summary labels and window text", () => {
    const all = buildStatsScopeSummary(STATS, "all");
    expect(all.scopeLabel).toBe("All sessions");
    expect(all.versionLabel).toBe("2 Java versions");
    expect(all.summaryLine).toContain("2 sessions");
    expect(all.summaryLine).toContain("2 Java versions");
    expect(all.summaryLine).not.toContain("All sessions");

    const scoped = buildStatsScopeSummary(SESSION_ONE_STATS, 1);
    expect(scoped.scopeLabel).toBe("Session 1");
    expect(scoped.versionLabel).toBe("Java 1.20.4");
    expect(scoped.summaryLine).toContain("Session 1");
    expect(scoped.windowText).toMatch(/→/);
  });

  test("builds session scope options", () => {
    const options = buildStatsScopeOptions(STATS);
    expect(options).toHaveLength(3);
    expect(options[0]).toMatchObject({ value: "all", label: "All sessions (2)" });
    expect(options[1]).toMatchObject({ value: "1" });
    expect(options[1]?.description).toContain("Java 1.20.4");
    expect(options[2]?.keywords).toEqual(["2", "1.21"]);
  });
});
