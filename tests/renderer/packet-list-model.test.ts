import { describe, expect, test } from "bun:test";
import type { FilterMatchResult, FilterRule, PacketSummary } from "@shared/contracts/models";
import type { InterceptQueueItem } from "@shared/intercept";
import {
  buildHighlightMap,
  buildMonitorListEntries,
} from "@/renderer/features/monitor/packets/packetListModel";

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

  test("pins held intercept rows, paused head first, above captured packets", () => {
    const queue: InterceptQueueItem[] = [
      {
        id: "held-1",
        status: "paused",
        version: "1.20.4",
        state: "play",
        direction: "outgoing",
        packetId: 4,
        name: "chat_command",
        length: 20,
        timestamp: 3,
      },
      {
        id: "held-2",
        status: "queued",
        version: "1.20.4",
        state: "play",
        direction: "incoming",
        packetId: 38,
        name: "keep_alive",
        length: 9,
        timestamp: 4,
      },
    ];
    const packets: PacketSummary[] = [
      {
        id: 7,
        direction: "incoming",
        state: "play",
        version: "1.20.4",
        packetId: 38,
        name: "keep_alive",
        provenance: { kind: "relayed" },
        length: 9,
        timestamp: 2,
      },
    ];
    const entries = buildMonitorListEntries(queue, packets);
    expect(entries.map((entry) => entry.key)).toEqual([
      "intercept:held-1",
      "intercept:held-2",
      "packet:7",
    ]);
    expect(entries[0]).toMatchObject({ kind: "intercept", item: { status: "paused" } });
    expect(entries[2]).toMatchObject({ kind: "packet", packet: { id: 7 } });
    expect(buildMonitorListEntries([], packets).map((entry) => entry.key)).toEqual(["packet:7"]);
  });
});
