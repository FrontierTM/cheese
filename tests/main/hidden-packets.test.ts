import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { HiddenPacketType, PacketSummary, PacketTypeInfo } from "@shared/contracts/models";
import {
  augmentPacketTypesWithCapture,
  HIDDEN_PRESETS,
  hiddenEntriesForPreset,
  hiddenPacketTypeCount,
  hiddenPacketTypeKey,
  hiddenPacketTypeMatches,
  isPacketHidden,
  isPacketTypeHidden,
  MAX_HIDDEN_NAME_LENGTH,
  MAX_HIDDEN_PACKET_TYPES_PER_VERSION,
  readHiddenPacketType,
  readHiddenPacketTypeList,
  sanitizeHiddenPacketTypesState,
  toggleHiddenPacketType,
} from "@shared/filters/hiddenPackets";
import { parseSearchQuery } from "@shared/search";
import { AppService } from "@/main/app/AppService";
import { splitFilteredPackets } from "@/renderer/lib/packets/packets";
import { makeTempDir, removeDir } from "../support/helpers";

const cleanups: string[] = [];

afterEach(() => {
  while (cleanups.length) {
    const dir = cleanups.pop();
    if (dir) removeDir(dir);
  }
});

function setupApp() {
  const root = makeTempDir("hidden-packets");
  cleanups.push(root);
  const dataDir = join(root, "data");
  const downloadsDir = join(root, "downloads");
  const service = new AppService({
    dataDir,
    downloadsDir,
    emit: () => undefined,
    now: () => 1_700_000_000_000,
  });
  return { root, dataDir, downloadsDir, service };
}

function packet(
  overrides: Partial<PacketSummary> & Pick<PacketSummary, "name" | "state" | "direction">,
): PacketSummary {
  return {
    id: 1,
    sessionId: 1,
    version: "1.20.4",
    packetId: 0,
    provenance: { kind: "relayed" },
    length: 12,
    timestamp: 1,
    ...overrides,
  };
}

const keepAliveIn: PacketTypeInfo = {
  name: "keep_alive",
  packetId: 0x24,
  state: "play",
  direction: "incoming",
};
const keepAliveOut: PacketTypeInfo = {
  name: "keep_alive",
  packetId: 0x18,
  state: "play",
  direction: "outgoing",
};
const mapChunkIn: PacketTypeInfo = {
  name: "map_chunk",
  packetId: 0x27,
  state: "play",
  direction: "incoming",
};
const positionOut: PacketTypeInfo = {
  name: "position",
  packetId: 0x14,
  state: "play",
  direction: "outgoing",
};
const chatOut: PacketTypeInfo = {
  name: "chat_message",
  packetId: 0x06,
  state: "play",
  direction: "outgoing",
};
const customPayloadIn: PacketTypeInfo = {
  name: "custom_payload",
  packetId: 0x18,
  state: "play",
  direction: "incoming",
};

describe("shared hidden packet helpers", () => {
  test("validates and normalizes untrusted hidden packet entries", () => {
    expect(
      readHiddenPacketType({
        name: "  keep_alive ",
        state: "play",
        direction: "incoming",
        packetId: 0x24,
      }),
    ).toEqual({ name: "keep_alive", state: "play", direction: "incoming", packetId: 0x24 });
    expect(
      readHiddenPacketType({ name: "map_chunk", state: "play", direction: "incoming" }),
    ).toEqual({
      name: "map_chunk",
      state: "play",
      direction: "incoming",
    });

    expect(readHiddenPacketType(null)).toBeNull();
    expect(readHiddenPacketType({ name: "", state: "play", direction: "incoming" })).toBeNull();
    expect(
      readHiddenPacketType({
        name: "x".repeat(MAX_HIDDEN_NAME_LENGTH + 1),
        state: "play",
        direction: "incoming",
      }),
    ).toBeNull();
    expect(
      readHiddenPacketType({ name: "bad\nname", state: "play", direction: "incoming" }),
    ).toBeNull();
    expect(readHiddenPacketType({ name: "x", state: "play", direction: "sideways" })).toBeNull();
    expect(readHiddenPacketType({ name: "x", state: "unknown", direction: "incoming" })).toBeNull();
    expect(
      readHiddenPacketType({ name: "x", state: "play", direction: "incoming", packetId: -1 }),
    ).toBeNull();
    expect(
      readHiddenPacketType({ name: "x", state: "play", direction: "incoming", packetId: 1.5 }),
    ).toBeNull();
    expect(
      readHiddenPacketType({ name: "x", state: "play", direction: "incoming", packetId: "1" }),
    ).toBeNull();
  });

  test("dedupes lists and sanitizes persisted per-version maps", () => {
    const entries = readHiddenPacketTypeList([
      { name: "keep_alive", state: "play", direction: "incoming", packetId: 1 },
      { name: "keep_alive", state: "play", direction: "incoming", packetId: 2 },
      { name: "map_chunk", state: "play", direction: "incoming" },
    ]);
    expect(entries).toHaveLength(2);
    expect(entries?.[0]?.packetId).toBe(1);
    expect(readHiddenPacketTypeList("nope")).toBeNull();
    expect(readHiddenPacketTypeList([{ name: "x" }])).toBeNull();
    expect(
      readHiddenPacketTypeList(
        Array.from({ length: MAX_HIDDEN_PACKET_TYPES_PER_VERSION + 1 }, (_, index) => ({
          name: `p${index}`,
          state: "play",
          direction: "incoming",
        })),
      ),
    ).toBeNull();

    const sanitized = sanitizeHiddenPacketTypesState(
      {
        "1.20.4": [
          { name: "keep_alive", state: "play", direction: "incoming" },
          { name: "broken" },
          { name: "keep_alive", state: "play", direction: "incoming" },
        ],
        "9.9.9": [{ name: "map_chunk", state: "play", direction: "incoming" }],
        __proto__: [{ name: "x", state: "play", direction: "outgoing" }],
        bad: "nope",
      },
      ["1.20.4"],
    );
    expect(Object.keys(sanitized)).toEqual(["1.20.4"]);
    expect(sanitized["1.20.4"]).toEqual([
      { name: "keep_alive", state: "play", direction: "incoming" },
    ]);
    expect(sanitizeHiddenPacketTypesState(null)).toEqual({});
  });

  test("matches by name-primary rules, state/direction scope, channel suffix, and id fallback", () => {
    const entry: HiddenPacketType = {
      name: "keep_alive",
      state: "play",
      direction: "incoming",
      packetId: 0x24,
    };
    expect(hiddenPacketTypeMatches(entry, keepAliveIn)).toBe(true);
    expect(hiddenPacketTypeMatches(entry, keepAliveOut)).toBe(false);
    expect(hiddenPacketTypeMatches(entry, { ...keepAliveIn, name: "renamed_keep_alive" })).toBe(
      true,
    );
    expect(
      hiddenPacketTypeMatches(entry, {
        ...keepAliveIn,
        name: "keep_alive",
        packetId: 0x25,
      }),
    ).toBe(true);
    expect(
      hiddenPacketTypeMatches(entry, {
        ...keepAliveIn,
        name: "renamed_keep_alive",
        packetId: 0x25,
      }),
    ).toBe(false);

    const basePayload: HiddenPacketType = {
      name: "custom_payload",
      state: "play",
      direction: "incoming",
      packetId: 0x18,
    };
    expect(
      hiddenPacketTypeMatches(basePayload, {
        ...customPayloadIn,
        name: "custom_payload|minecraft:brand",
      }),
    ).toBe(true);
    // A base-name entry falls back to the packet id for renamed packets, but
    // only within the same state and direction.
    expect(
      hiddenPacketTypeMatches(basePayload, {
        ...customPayloadIn,
        name: "login_plugin_request|velocity:player_info",
        state: "login",
        direction: "outgoing",
      }),
    ).toBe(false);
    expect(
      hiddenPacketTypeMatches(basePayload, { ...customPayloadIn, name: "renamed_payload" }),
    ).toBe(true);
    expect(
      hiddenPacketTypeMatches(basePayload, {
        ...customPayloadIn,
        name: "renamed_payload",
        packetId: 0x19,
      }),
    ).toBe(false);

    const channelPayload: HiddenPacketType = {
      name: "custom_payload|minecraft:brand",
      state: "play",
      direction: "incoming",
      packetId: 0x18,
    };
    expect(
      hiddenPacketTypeMatches(channelPayload, {
        ...customPayloadIn,
        name: "custom_payload|minecraft:brand",
      }),
    ).toBe(true);
    expect(
      hiddenPacketTypeMatches(channelPayload, {
        ...customPayloadIn,
        name: "custom_payload|minecraft:register",
      }),
    ).toBe(false);

    const hidden = {
      "1.20.4": [entry],
      "1.21.5": [{ name: "map_chunk", state: "play" as const, direction: "incoming" as const }],
    };
    expect(
      isPacketHidden(packet({ name: "keep_alive", state: "play", direction: "incoming" }), hidden),
    ).toBe(true);
    expect(
      isPacketHidden(packet({ name: "keep_alive", state: "play", direction: "outgoing" }), hidden),
    ).toBe(false);
    expect(
      isPacketHidden(packet({ name: "map_chunk", state: "play", direction: "incoming" }), hidden),
    ).toBe(false);
    expect(
      isPacketHidden(
        packet({ version: "1.21.5", name: "map_chunk", state: "play", direction: "incoming" }),
        hidden,
      ),
    ).toBe(true);
    expect(
      isPacketHidden(
        packet({
          version: "constructor",
          name: "keep_alive",
          state: "play",
          direction: "incoming",
        }),
        {},
      ),
    ).toBe(false);
    expect(hiddenPacketTypeCount({}, "constructor")).toBe(0);
  });

  test("toggles entries and replaces channel-specific entries with the base type", () => {
    const channelEntry: HiddenPacketType = {
      name: "custom_payload|minecraft:brand",
      state: "play",
      direction: "incoming",
    };
    expect(isPacketTypeHidden(customPayloadIn, [channelEntry])).toBe(false);
    expect(
      isPacketTypeHidden({ ...customPayloadIn, name: "custom_payload|minecraft:brand" }, [
        channelEntry,
      ]),
    ).toBe(true);

    const hidden = toggleHiddenPacketType([channelEntry], customPayloadIn, true);
    expect(hidden).toEqual([
      { name: "custom_payload", state: "play", direction: "incoming", packetId: 0x18 },
    ]);
    expect(isPacketTypeHidden(customPayloadIn, hidden)).toBe(true);
    expect(toggleHiddenPacketType(hidden, customPayloadIn, false)).toEqual([]);

    const withKeepAlive = toggleHiddenPacketType([], keepAliveIn, true);
    expect(withKeepAlive).toEqual([
      {
        name: "keep_alive",
        state: "play",
        direction: "incoming",
        packetId: 0x24,
      },
    ]);
    expect(toggleHiddenPacketType(withKeepAlive, keepAliveIn, true)).toEqual(withKeepAlive);
  });

  test("resolves defaults, movement, only-movement, and all presets against a version catalog", () => {
    const types = [keepAliveIn, keepAliveOut, mapChunkIn, positionOut, chatOut, customPayloadIn];
    expect(HIDDEN_PRESETS.map((preset) => preset.id)).toEqual([
      "defaults",
      "movement",
      "only-movement",
      "all",
    ]);

    const defaults = hiddenEntriesForPreset(types, "defaults");
    expect(defaults.map((entry) => `${entry.direction}:${entry.name}`)).toEqual([
      "incoming:keep_alive",
      "outgoing:keep_alive",
      "incoming:map_chunk",
      "outgoing:position",
    ]);

    const movement = hiddenEntriesForPreset(types, "movement");
    expect(movement.map((entry) => `${entry.direction}:${entry.name}`)).toEqual([
      "outgoing:position",
    ]);

    // Pakkit-style extended preset: hide every non-movement play packet type.
    const onlyMovement = hiddenEntriesForPreset(types, "only-movement");
    expect(onlyMovement.map((entry) => `${entry.direction}:${entry.name}`)).toEqual([
      "incoming:keep_alive",
      "outgoing:keep_alive",
      "incoming:map_chunk",
      "outgoing:chat_message",
      "incoming:custom_payload",
    ]);

    const all = hiddenEntriesForPreset(types, "all");
    expect(all).toHaveLength(types.length);
    expect(hiddenEntriesForPreset([chatOut], "defaults")).toEqual([]);

    const loginType: PacketTypeInfo = {
      name: "keep_alive",
      packetId: 1,
      state: "login",
      direction: "outgoing",
    };
    expect(hiddenEntriesForPreset([loginType], "defaults")).toEqual([]);
    expect(hiddenEntriesForPreset([loginType], "only-movement")).toEqual([]);
    expect(hiddenEntriesForPreset([loginType], "all")).toHaveLength(1);
  });

  test("augments a catalog with unknown captured types and supports split filtering", () => {
    const augmented = augmentPacketTypesWithCapture(
      [customPayloadIn],
      [
        packet({
          id: 1,
          name: "custom_payload|minecraft:brand",
          state: "play",
          direction: "incoming",
          packetId: 0x18,
        }),
        packet({
          id: 2,
          name: "unknown_packet_0x7f",
          state: "play",
          direction: "outgoing",
          packetId: 0x7f,
        }),
        packet({
          id: 3,
          version: "1.8.8",
          name: "keep_alive",
          state: "play",
          direction: "incoming",
          packetId: 0x00,
        }),
      ],
      "1.20.4",
    );
    expect(augmented.map((type) => type.name)).toEqual(["custom_payload", "unknown_packet_0x7f"]);

    const packets = [
      packet({ id: 1, name: "keep_alive", state: "play", direction: "incoming" }),
      packet({ id: 2, name: "keep_alive", state: "play", direction: "outgoing", packetId: 0x18 }),
      packet({ id: 3, name: "chat_message", state: "play", direction: "outgoing", packetId: 0x06 }),
    ];
    const hiddenPacketTypes = {
      "1.20.4": [{ name: "keep_alive", state: "play" as const, direction: "incoming" as const }],
    };
    const filter = {
      direction: "all" as const,
      parsed: parseSearchQuery(""),
      hiddenPacketTypes,
    };
    const split = splitFilteredPackets(packets, filter);
    expect(split.visible.map((entry) => entry.id)).toEqual([2, 3]);
    expect(split.hidden.map((entry) => entry.id)).toEqual([1]);

    const outgoingOnly = splitFilteredPackets(packets, { ...filter, direction: "outgoing" });
    expect(outgoingOnly.visible.map((entry) => entry.id)).toEqual([2, 3]);
    expect(outgoingOnly.hidden).toEqual([]);

    const searchChat = splitFilteredPackets(packets, {
      ...filter,
      parsed: parseSearchQuery("packet:chat_message"),
    });
    expect(searchChat.visible.map((entry) => entry.id)).toEqual([3]);
    expect(searchChat.hidden).toEqual([]);

    const hiddenByName = {
      "1.20.4": [
        { name: "unknown_packet_0x7f", state: "play" as const, direction: "outgoing" as const },
      ],
    };
    expect(
      hiddenPacketTypeKey({ state: "play", direction: "incoming", name: "keep_alive" }),
    ).not.toBe(hiddenPacketTypeKey({ state: "play", direction: "outgoing", name: "keep_alive" }));
    expect(
      isPacketHidden(
        packet({ name: "unknown_packet_0x7f", state: "play", direction: "outgoing" }),
        hiddenByName,
      ),
    ).toBe(true);
  });
});

describe("AppService hidden packet types", () => {
  test("serves version packet types and persists per-version hidden lists", () => {
    const { service, dataDir, downloadsDir } = setupApp();
    expect(service.getBootstrap().hiddenPacketTypes).toEqual({});

    const listed = service.getPacketTypes("1.20.4");
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(
      listed.data.types.some((type) => type.name === "keep_alive" && type.direction === "incoming"),
    ).toBe(true);
    expect(
      listed.data.types.some((type) => type.name === "keep_alive" && type.direction === "outgoing"),
    ).toBe(true);
    expect(
      listed.data.types.some((type) => type.name === "map_chunk" && type.state === "play"),
    ).toBe(true);
    expect(
      listed.data.types.some(
        (type) => type.name === "set_protocol" && type.state === "handshaking",
      ),
    ).toBe(true);
    const badVersion = service.getPacketTypes("9.9.9");
    expect(badVersion.ok).toBe(false);
    if (!badVersion.ok) expect(badVersion.error.code).toBe("invalid_version");

    const saved = service.setHiddenPacketTypes("1.20.4", [
      { name: "keep_alive", state: "play", direction: "incoming", packetId: 0x24 },
      { name: "keep_alive", state: "play", direction: "incoming", packetId: 0x99 },
      { name: "map_chunk", state: "play", direction: "incoming" },
    ]);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.data.hiddenPacketTypes["1.20.4"]).toEqual([
      { name: "keep_alive", state: "play", direction: "incoming", packetId: 0x24 },
      { name: "map_chunk", state: "play", direction: "incoming" },
    ]);

    const secondVersion = service.setHiddenPacketTypes("1.8.8", [
      { name: "update_time", state: "play", direction: "incoming" },
    ]);
    expect(secondVersion.ok).toBe(true);

    // Existing filter data stays intact in the same store.
    expect(service.saveRecentSearches(["packet:map_chunk"]).ok).toBe(true);
    const reloaded = new AppService({ dataDir, downloadsDir, emit: () => undefined });
    const bootstrap = reloaded.getBootstrap();
    expect(bootstrap.hiddenPacketTypes["1.20.4"]).toHaveLength(2);
    expect(bootstrap.hiddenPacketTypes["1.8.8"]).toEqual([
      { name: "update_time", state: "play", direction: "incoming" },
    ]);
    expect(bootstrap.recentSearches).toEqual(["packet:map_chunk"]);

    const tooMany = service.setHiddenPacketTypes(
      "1.20.4",
      Array.from({ length: MAX_HIDDEN_PACKET_TYPES_PER_VERSION + 1 }, (_, index) => ({
        name: `p${index}`,
        state: "play",
        direction: "incoming",
      })),
    );
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.error.code).toBe("invalid_hidden_packets");

    const malformed = service.setHiddenPacketTypes("1.20.4", [{ name: "keep_alive" }]);
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.error.code).toBe("invalid_hidden_packets");

    const clearedOne = service.setHiddenPacketTypes("1.20.4", []);
    expect(clearedOne.ok).toBe(true);
    if (clearedOne.ok) {
      expect(clearedOne.data.hiddenPacketTypes["1.20.4"]).toBeUndefined();
      expect(clearedOne.data.hiddenPacketTypes["1.8.8"]).toBeDefined();
    }

    const clearedAll = service.clearHiddenPacketTypes();
    expect(clearedAll.ok).toBe(true);
    if (clearedAll.ok) expect(clearedAll.data.hiddenPacketTypes).toEqual({});
    const badClear = service.clearHiddenPacketTypes("1.20.4");
    expect(badClear.ok).toBe(false);
    if (!badClear.ok) expect(badClear.error.code).toBe("invalid_hidden_packets");
    const badClearVersion = service.clearHiddenPacketTypes(["9.9.9"]);
    expect(badClearVersion.ok).toBe(false);
    if (!badClearVersion.ok) expect(badClearVersion.error.code).toBe("invalid_version");
  });

  test("applies built-in presets from the selected version's protocol catalog", () => {
    const { service, dataDir, downloadsDir } = setupApp();
    const defaults = service.applyHiddenPreset("1.20.4", "defaults");
    expect(defaults.ok).toBe(true);
    if (!defaults.ok) return;
    const defaultNames = new Set(
      (defaults.data.hiddenPacketTypes["1.20.4"] ?? []).map((entry) => entry.name),
    );
    expect(defaultNames.has("keep_alive")).toBe(true);
    expect(defaultNames.has("map_chunk")).toBe(true);
    expect(defaultNames.has("position")).toBe(true);
    expect(defaultNames.has("chat_message")).toBe(false);
    expect(defaultNames.has("set_protocol")).toBe(false);

    const movement = service.applyHiddenPreset("1.20.4", "movement");
    expect(movement.ok).toBe(true);
    if (!movement.ok) return;
    const movementNames = new Set(
      (movement.data.hiddenPacketTypes["1.20.4"] ?? []).map((entry) => entry.name),
    );
    expect(movementNames.has("position")).toBe(true);
    expect(movementNames.has("rel_entity_move")).toBe(true);
    expect(movementNames.has("keep_alive")).toBe(false);

    const onlyMovement = service.applyHiddenPreset("1.20.4", "only-movement");
    expect(onlyMovement.ok).toBe(true);
    if (!onlyMovement.ok) return;
    const onlyMovementNames = new Set(
      (onlyMovement.data.hiddenPacketTypes["1.20.4"] ?? []).map((entry) => entry.name),
    );
    expect(onlyMovementNames.has("position")).toBe(false);
    expect(onlyMovementNames.has("rel_entity_move")).toBe(false);
    expect(onlyMovementNames.has("keep_alive")).toBe(true);
    expect(onlyMovementNames.has("chat_message")).toBe(true);

    const all = service.applyHiddenPreset("1.20.4", "all");
    expect(all.ok).toBe(true);
    if (!all.ok) return;
    const catalog = service.getPacketTypes("1.20.4");
    expect(catalog.ok).toBe(true);
    if (!catalog.ok) return;
    expect(all.data.hiddenPacketTypes["1.20.4"]).toHaveLength(catalog.data.types.length);

    const badPreset = service.applyHiddenPreset("1.20.4", "nope");
    expect(badPreset.ok).toBe(false);
    if (!badPreset.ok) expect(badPreset.error.code).toBe("invalid_hidden_preset");
    const badVersion = service.applyHiddenPreset("9.9.9", "defaults");
    expect(badVersion.ok).toBe(false);
    if (!badVersion.ok) expect(badVersion.error.code).toBe("invalid_version");

    const reloaded = new AppService({ dataDir, downloadsDir, emit: () => undefined });
    expect(reloaded.getBootstrap().hiddenPacketTypes["1.20.4"]).toHaveLength(
      catalog.data.types.length,
    );
  });
});
