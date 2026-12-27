import { describe, expect, test } from "bun:test";
import type { FilterMatchResult, FilterRule } from "@shared/contracts/models";
import { buildHighlightMap } from "@/renderer/features/monitor/packets/packetListModel";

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

describe("packet list model", () => {
  test("builds highlight rows only for enabled highlight rules with results", () => {
    const rules = [
      rule({ id: "a", name: "Keep alive", color: "mint" }),
      rule({ id: "b", name: "Disabled", enabled: false }),
      rule({
        id: "c",
        name: "No highlight",
        actions: { highlight: false, alert: "off", capture: "keep" },
      }),
      rule({ id: "d", name: "Missing result" }),
    ];
    const results: FilterMatchResult[] = [
      { id: "a", packetIds: [1, 2], contentMatches: 0 },
      { id: "b", packetIds: [3], contentMatches: 0 },
      { id: "c", packetIds: [4], contentMatches: 0 },
    ];

    const map = buildHighlightMap(rules, results);
    expect([...map.entries()]).toEqual([
      [1, { color: "mint", names: ["Keep alive"] }],
      [2, { color: "mint", names: ["Keep alive"] }],
    ]);
  });

  test("merges overlapping rules in rule order and dedupes names", () => {
    const rules = [
      rule({ id: "first", name: "First", color: "mint" }),
      rule({ id: "second", name: "Second", color: "coral" }),
    ];
    const results: FilterMatchResult[] = [
      { id: "first", packetIds: [7], contentMatches: 0 },
      { id: "second", packetIds: [7, 8], contentMatches: 0 },
    ];

    const map = buildHighlightMap(rules, results);
    expect(map.get(7)).toEqual({ color: "mint", names: ["First", "Second"] });
    expect(map.get(8)).toEqual({ color: "coral", names: ["Second"] });
  });

  test("returns an empty map when rules or results are missing", () => {
    expect(buildHighlightMap([], []).size).toBe(0);
    expect(buildHighlightMap([rule({ id: "a", name: "A" })], []).size).toBe(0);
  });
});
