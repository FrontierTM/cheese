import { describe, expect, test } from "bun:test";
import type { PacketSummary } from "@shared/contracts/models";
import {
  captureFacets,
  groupSearchSuggestions,
  moveSuggestionIndex,
} from "@/renderer/features/monitor/search/monitorSearchModel";
import type { SearchSuggestion } from "@/renderer/lib/search/searchUi";

function packet(overrides: Partial<PacketSummary> & Pick<PacketSummary, "id">): PacketSummary {
  return {
    sessionId: 1,
    direction: "incoming",
    state: "play",
    version: "1.20.4",
    packetId: 0x26,
    name: "keep_alive",
    provenance: { kind: "relayed" },
    length: 9,
    timestamp: 1,
    ...overrides,
  };
}

function suggestion(
  overrides: Partial<SearchSuggestion> & Pick<SearchSuggestion, "id" | "section">,
): SearchSuggestion {
  return {
    label: "label",
    description: "description",
    insertText: "label",
    replaceStart: 0,
    replaceEnd: 0,
    ...overrides,
  };
}

describe("monitor search model", () => {
  test("captures packet facets ordered by frequency/name and caches per array", () => {
    const packets = [
      packet({
        id: 1,
        name: "move",
        channel: "mod:b",
        packetId: 0x26,
        sessionId: 2,
        version: "1.21",
      }),
      packet({
        id: 2,
        name: "chat",
        channel: "mod:a",
        packetId: 0x05,
        sessionId: 1,
        version: "1.20.4",
      }),
      packet({
        id: 3,
        name: "move",
        channel: "mod:b",
        packetId: 0x26,
        sessionId: 1,
        version: "1.20.4",
      }),
    ];

    const facets = captureFacets(packets);
    expect(facets.packetNames).toEqual(["move", "chat"]);
    expect(facets.channels).toEqual(["mod:b", "mod:a"]);
    expect(facets.sessions).toEqual([1, 2]);
    expect(facets.versions).toEqual(["1.20.4", "1.21"]);
    expect(facets.packetIds).toEqual(["0x05", "0x26"]);
    expect(facets.states).toEqual(["play"]);
    expect(captureFacets(packets)).toBe(facets);
  });

  test("groups only consecutive suggestions by section with global indices", () => {
    const suggestions = [
      suggestion({ id: "r1", section: "recents" }),
      suggestion({ id: "f1", section: "filters" }),
      suggestion({ id: "f2", section: "filters" }),
      suggestion({ id: "v1", section: "values" }),
    ];

    expect(
      groupSearchSuggestions(suggestions).map((group) => ({
        section: group.section,
        indices: group.items.map((item) => item.index),
        ids: group.items.map((item) => item.suggestion.id),
      })),
    ).toEqual([
      { section: "recents", indices: [0], ids: ["r1"] },
      { section: "filters", indices: [1, 2], ids: ["f1", "f2"] },
      { section: "values", indices: [3], ids: ["v1"] },
    ]);
    expect(groupSearchSuggestions([])).toEqual([]);
  });

  test("moves the active suggestion cursor with wrap-around", () => {
    expect(moveSuggestionIndex(-1, 1, 3)).toBe(0);
    expect(moveSuggestionIndex(-1, -1, 3)).toBe(2);
    expect(moveSuggestionIndex(2, 1, 3)).toBe(0);
    expect(moveSuggestionIndex(0, -1, 3)).toBe(2);
    expect(moveSuggestionIndex(-1, 1, 0)).toBe(-1);
  });
});
