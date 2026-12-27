import { describe, expect, test } from "bun:test";
import type {
  FilterEvaluation,
  FilterProfile,
  FilterRule,
  PacketSummary,
} from "@shared/contracts/models";
import {
  buildFiltersSummaryLine,
  buildRuleStats,
  hasActiveExclusionRule,
} from "@/renderer/features/filters/filtersViewModel";

function rule(overrides: Partial<FilterRule> & Pick<FilterRule, "id" | "name">): FilterRule {
  return {
    description: "",
    query: "packet:keep_alive",
    color: "cheese",
    enabled: true,
    actions: { highlight: true, alert: "off", capture: "keep" },
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function packet(id: number, length: number): PacketSummary {
  return {
    id,
    sessionId: 1,
    direction: "incoming",
    state: "play",
    version: "1.20.4",
    packetId: 0x26,
    name: "keep_alive",
    provenance: { kind: "relayed" },
    length,
    timestamp: 1,
  };
}

describe("filters view model", () => {
  test("builds per-rule counts, byte sums, and content matches", () => {
    const evaluation: FilterEvaluation = {
      results: [
        { id: "a", packetIds: [1, 2, 99], contentMatches: 3 },
        { id: "b", packetIds: [], contentMatches: 0 },
      ],
      ignoredPackets: 0,
      ignoredBytes: 0,
      skippedPackets: 0,
      skippedBytes: 0,
    };
    const stats = buildRuleStats(evaluation, [packet(1, 100), packet(2, 50), packet(3, 999)]);
    expect(stats.get("a")).toEqual({ count: 3, bytes: 150, contentMatches: 3 });
    expect(stats.get("b")).toEqual({ count: 0, bytes: 0, contentMatches: 0 });
  });

  test("detects only enabled capture-exclusion rules", () => {
    expect(hasActiveExclusionRule([])).toBe(false);
    expect(hasActiveExclusionRule([rule({ id: "a", name: "A" })])).toBe(false);
    expect(
      hasActiveExclusionRule([
        rule({
          id: "a",
          name: "A",
          actions: { highlight: true, alert: "off", capture: "ignore" },
        }),
      ]),
    ).toBe(true);
    expect(
      hasActiveExclusionRule([
        rule({
          id: "a",
          name: "A",
          enabled: false,
          actions: { highlight: true, alert: "off", capture: "ignore" },
        }),
      ]),
    ).toBe(false);
  });

  test("summarizes saved/enabled/profile/exclusion/skipped counts", () => {
    const profile = { id: "p", name: "P" } as FilterProfile;
    const evaluation: FilterEvaluation = {
      results: [],
      ignoredPackets: 2,
      ignoredBytes: 2048,
      skippedPackets: 1,
      skippedBytes: 512,
    };
    expect(
      buildFiltersSummaryLine({
        filters: [rule({ id: "a", name: "A" }), rule({ id: "b", name: "B", enabled: false })],
        profiles: [profile],
        enabledCount: 1,
        evaluation,
        showExclusionNote: true,
      }),
    ).toContain("2 saved · 1 enabled · 1 profile · 2 ignored");
    expect(
      buildFiltersSummaryLine({
        filters: [],
        profiles: [],
        enabledCount: 0,
        evaluation: { ...evaluation, ignoredPackets: 0, ignoredBytes: 0 },
        showExclusionNote: false,
      }),
    ).toContain("0 saved · 0 enabled");
  });
});
