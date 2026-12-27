import { describe, expect, test } from "bun:test";
import type { HiddenPacketTypes, PacketSummary, PacketTypeInfo } from "@shared/contracts/models";
import {
  compareVersionLabels,
  countCapturedHiddenPackets,
  countCapturedPacketTypes,
  entrySummary,
  filterPacketTypes,
  groupPacketTypes,
} from "@/renderer/features/filters/hidden/hiddenPacketTypesModel";

const TYPES: PacketTypeInfo[] = [
  { name: "keep_alive", packetId: 0x26, state: "play", direction: "incoming" },
  { name: "chat_message", packetId: 0x05, state: "play", direction: "incoming" },
  { name: "move_player", packetId: 0x14, state: "play", direction: "outgoing" },
  { name: "ping", packetId: 0x00, state: "status", direction: "incoming" },
];

function packet(overrides: Partial<PacketSummary> = {}): PacketSummary {
  return {
    id: 1,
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

describe("hidden packet types model", () => {
  test("groups packet types by state/direction in encounter order", () => {
    const groups = groupPacketTypes(TYPES);
    expect(groups.map((group) => [group.state, group.direction, group.types.length])).toEqual([
      ["play", "incoming", 2],
      ["play", "outgoing", 1],
      ["status", "incoming", 1],
    ]);
    expect(groups[0]?.key).toBe("play\u0000incoming");
  });

  test("filters packet types by state, direction, name, hex id and decimal id", () => {
    expect(filterPacketTypes(TYPES, "chat", "all", "all").map((type) => type.name)).toEqual([
      "chat_message",
    ]);
    expect(filterPacketTypes(TYPES, "0x26", "all", "all").map((type) => type.name)).toEqual([
      "keep_alive",
    ]);
    expect(filterPacketTypes(TYPES, "20", "all", "all").map((type) => type.name)).toEqual([
      "move_player",
    ]);
    expect(filterPacketTypes(TYPES, "", "status", "all").map((type) => type.name)).toEqual([
      "ping",
    ]);
    expect(filterPacketTypes(TYPES, "", "all", "outgoing").map((type) => type.name)).toEqual([
      "move_player",
    ]);
  });

  test("counts captured packet types for one version", () => {
    const counts = countCapturedPacketTypes(
      [
        packet(),
        packet({ id: 2 }),
        packet({ id: 3, name: "move_player", direction: "outgoing", version: "1.21" }),
      ],
      "1.20.4",
    );
    expect(counts.get("play\u0000incoming\u0000keep_alive")).toBe(2);
    expect(counts.size).toBe(1);
  });

  test("counts captured rows hidden by hidden packet types", () => {
    const hidden: HiddenPacketTypes = {
      "1.20.4": [{ name: "keep_alive", state: "play", direction: "incoming", packetId: 0x26 }],
    };
    expect(
      countCapturedHiddenPackets(
        [packet(), packet({ id: 2 }), packet({ id: 3, version: "1.21" })],
        "1.20.4",
        hidden,
      ),
    ).toBe(2);
    expect(countCapturedHiddenPackets([packet()], "1.21", hidden)).toBe(0);
  });

  test("formats hidden entries and sorts version labels numerically", () => {
    expect(entrySummary({ name: "keep_alive", state: "play", direction: "incoming" })).toBe(
      "play · in · keep_alive",
    );
    expect(["1.10", "1.9", "1.8", "1.21"].sort(compareVersionLabels)).toEqual([
      "1.8",
      "1.9",
      "1.10",
      "1.21",
    ]);
  });
});
