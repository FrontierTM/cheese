import { describe, expect, test } from "bun:test";
import type { JsonPathSegment, PacketFieldMap, ProtocolState } from "@shared/contracts/models";
import {
  buildFieldMapIndex,
  formatHexOffset,
  formatJsonPath,
  jsonPathKey,
} from "@shared/protocol/fieldMap";
import { PacketStore } from "@/main/capture/PacketStore";
import { getProtocolVersion, protocol, SUPPORTED_VERSIONS } from "@/main/protocol/catalog";
import { extractPacketFieldMap } from "@/main/protocol/generated/nmpSlim.js";

type Direction = "incoming" | "outgoing";

function serialize(
  version: string,
  state: ProtocolState,
  direction: Direction,
  name: string,
  params: unknown,
): Buffer {
  // NMP's serializer directions are the inverse of the de/serializer flag:
  // isServer=true emits clientbound (toClient), isServer=false serverbound.
  const serializer = protocol.createSerializer({
    state: state as any,
    isServer: direction === "incoming",
    version,
    customPackets: undefined,
  });
  return Buffer.from(serializer.createPacketBuffer({ name, params }));
}

function extract(
  version: string,
  state: ProtocolState,
  direction: Direction,
  raw: Buffer,
): PacketFieldMap {
  const map = extractPacketFieldMap({ version, state, direction, raw });
  expect(map).not.toBeNull();
  return map as PacketFieldMap;
}

function spanFor(map: PacketFieldMap, path: JsonPathSegment[]) {
  return map.spans.find((span) => jsonPathKey(span.path) === jsonPathKey(path));
}

function bytesFor(map: PacketFieldMap, path: JsonPathSegment[]): [number, number] {
  const span = spanFor(map, path);
  expect(span, `missing span ${formatJsonPath(path)}`).toBeDefined();
  return [span?.start ?? 0, span?.end ?? 0];
}

describe("field span extraction", () => {
  test("maps the packet id header and top-level fields", () => {
    const raw = serialize("1.20.4", "play", "incoming", "position", {
      x: 1,
      y: 2,
      z: 3,
      yaw: 4,
      pitch: 5,
      flags: 0,
      teleportId: 7,
    });
    const map = extract("1.20.4", "play", "incoming", raw);
    expect(map.header).toEqual({ start: 0, end: 1 });
    expect(map.truncated).toBe(false);
    expect(bytesFor(map, [])).toEqual([1, raw.length]);
    expect(bytesFor(map, ["x"])).toEqual([1, 9]);
    expect(bytesFor(map, ["y"])).toEqual([9, 17]);
    expect(bytesFor(map, ["z"])).toEqual([17, 25]);
    expect(bytesFor(map, ["yaw"])).toEqual([25, 29]);
    expect(bytesFor(map, ["pitch"])).toEqual([29, 33]);
    expect(bytesFor(map, ["flags"])).toEqual([33, 34]);
    expect(bytesFor(map, ["teleportId"])).toEqual([34, 35]);

    const index = buildFieldMapIndex(map);
    expect(index.resolveByte(0)).toEqual({
      kind: "packet_id",
      range: { start: 0, end: 1 },
    });
    expect(index.resolveByte(1)).toEqual({
      kind: "field",
      path: ["x"],
      range: { start: 1, end: 9 },
    });
    expect(index.resolveByte(34)).toEqual({
      kind: "field",
      path: ["teleportId"],
      range: { start: 34, end: 35 },
    });
    expect(index.resolveByte(35)).toEqual({ kind: "unmapped", range: null });
  });

  test("maps nested containers and arrays with deepest-byte resolution", () => {
    const raw = serialize("1.20.4", "play", "incoming", "statistics", {
      entries: [
        { categoryId: 1, statisticId: 2, value: 3 },
        { categoryId: 4, statisticId: 5, value: 6 },
        { categoryId: 7, statisticId: 8, value: 9 },
      ],
    });
    const map = extract("1.20.4", "play", "incoming", raw);
    expect(bytesFor(map, ["entries"])).toEqual([1, raw.length]);
    expect(bytesFor(map, ["entries", 0])).toEqual([2, 5]);
    expect(bytesFor(map, ["entries", 1])).toEqual([5, 8]);
    expect(bytesFor(map, ["entries", 2])).toEqual([8, 11]);
    expect(bytesFor(map, ["entries", 0, "categoryId"])).toEqual([2, 3]);
    expect(bytesFor(map, ["entries", 0, "statisticId"])).toEqual([3, 4]);
    expect(bytesFor(map, ["entries", 0, "value"])).toEqual([4, 5]);
    expect(bytesFor(map, ["entries", 2, "value"])).toEqual([10, 11]);

    const index = buildFieldMapIndex(map);
    // The array count varint at byte 1 belongs only to the array field.
    expect(index.resolveByte(1)).toMatchObject({
      kind: "field",
      path: ["entries"],
      range: { start: 1, end: raw.length },
    });
    // A byte inside an element field resolves to the deepest leaf, not the element/array.
    expect(index.resolveByte(3)).toMatchObject({
      kind: "field",
      path: ["entries", 0, "statisticId"],
    });
    // Path lookup falls back to the nearest enclosing field span.
    expect(index.resolvePath(["entries", 1, "value", "unknown"])).toMatchObject({
      path: ["entries", 1, "value"],
      start: 7,
      end: 8,
    });
    expect(index.resolvePath(["entries", 0])).toMatchObject({ start: 2, end: 5 });
    expect(index.resolvePath(["unknown"])).toBeNull();
    expect(index.resolvePath([])).toMatchObject({ start: 1, end: raw.length });
  });

  test("maps primitive arrays, UUID arrays and nested arrays", () => {
    const removeRaw = serialize("1.20.4", "play", "incoming", "player_remove", {
      players: ["00000000-0000-0000-0000-000000000001", "00000000-0000-0000-0000-000000000002"],
    });
    const removeMap = extract("1.20.4", "play", "incoming", removeRaw);
    expect(bytesFor(removeMap, ["players"])).toEqual([1, removeRaw.length]);
    expect(bytesFor(removeMap, ["players", 0])).toEqual([2, 18]);
    expect(bytesFor(removeMap, ["players", 1])).toEqual([18, 34]);

    const suggestionsRaw = serialize("1.20.4", "play", "incoming", "chat_suggestions", {
      action: 0,
      entries: ["hello", "world"],
    });
    const suggestionsMap = extract("1.20.4", "play", "incoming", suggestionsRaw);
    expect(bytesFor(suggestionsMap, ["action"])).toEqual([1, 2]);
    expect(bytesFor(suggestionsMap, ["entries"])).toEqual([2, suggestionsRaw.length]);
    expect(bytesFor(suggestionsMap, ["entries", 0])).toEqual([3, 9]);
    expect(bytesFor(suggestionsMap, ["entries", 1])).toEqual([9, suggestionsRaw.length]);
  });

  test("maps map_chunk nested arrays and opaque NBT/buffer fields", () => {
    const raw = serialize("1.20.4", "play", "incoming", "map_chunk", {
      x: 0,
      z: 0,
      heightmaps: { type: "compound", name: "", value: {} },
      chunkData: Buffer.from([1, 2, 3, 4]),
      blockEntities: [],
      skyLightMask: [0n, 1n],
      blockLightMask: [],
      emptySkyLightMask: [],
      emptyBlockLightMask: [],
      skyLight: [Buffer.from([1, 2, 3, 4]), Buffer.from([5, 6, 7, 8])],
      blockLight: [],
    });
    const map = extract("1.20.4", "play", "incoming", raw);
    expect(bytesFor(map, ["x"])).toEqual([1, 5]);
    expect(bytesFor(map, ["z"])).toEqual([5, 9]);
    expect(bytesFor(map, ["heightmaps"])).toEqual([9, 11]);
    expect(bytesFor(map, ["heightmaps", "type"])).toEqual([9, 10]);
    expect(bytesFor(map, ["chunkData"])).toEqual([11, 16]);
    expect(bytesFor(map, ["skyLightMask"])).toEqual([17, 34]);
    expect(bytesFor(map, ["skyLightMask", 1])).toEqual([26, 34]);
    expect(bytesFor(map, ["skyLight"])).toEqual([37, 48]);
    expect(bytesFor(map, ["skyLight", 0])).toEqual([38, 43]);
    expect(bytesFor(map, ["skyLight", 0, 1])).toEqual([40, 41]);
    expect(bytesFor(map, ["skyLight", 1, 3])).toEqual([47, 48]);

    const index = buildFieldMapIndex(map);
    expect(index.resolveByte(12)).toMatchObject({ kind: "field", path: ["chunkData"] });
    expect(index.resolveByte(40)).toMatchObject({
      kind: "field",
      path: ["skyLight", 0, 1],
    });
    // Count prefix byte for the skyLight array maps to the array field.
    expect(index.resolveByte(37)).toMatchObject({ kind: "field", path: ["skyLight"] });
  });

  test("caps very large arrays while keeping the enclosing field span", () => {
    const entries = Array.from({ length: 600 }, (_, index) => ({
      categoryId: index % 10,
      statisticId: index * 2,
      value: index * 3,
    }));
    const raw = serialize("1.20.4", "play", "incoming", "statistics", { entries });
    const map = extract("1.20.4", "play", "incoming", raw);
    expect(map.truncated).toBe(true);
    expect(spanFor(map, ["entries"])).toEqual({
      path: ["entries"],
      start: 1,
      end: raw.length,
    });
    expect(spanFor(map, ["entries", 0])).toBeUndefined();
    expect(map.spans.length).toBeLessThan(50);

    const index = buildFieldMapIndex(map);
    expect(index.resolvePath(["entries", 42, "value"])).toMatchObject({
      path: ["entries"],
    });
    expect(index.resolveByte(100)).toMatchObject({
      kind: "field",
      path: ["entries"],
    });
  });

  test("keeps outer array element spans when inner arrays are capped", () => {
    const section = Buffer.alloc(600, 1);
    const raw = serialize("1.20.4", "play", "incoming", "map_chunk", {
      x: 0,
      z: 0,
      heightmaps: { type: "compound", name: "", value: {} },
      chunkData: Buffer.alloc(0),
      blockEntities: [],
      skyLightMask: [],
      blockLightMask: [],
      emptySkyLightMask: [],
      emptyBlockLightMask: [],
      skyLight: [section, section],
      blockLight: [],
    });
    const map = extract("1.20.4", "play", "incoming", raw);
    expect(map.truncated).toBe(true);
    const section0 = spanFor(map, ["skyLight", 0]);
    const section1 = spanFor(map, ["skyLight", 1]);
    expect(section0).toBeDefined();
    expect(section1).toBeDefined();
    expect(section1?.start).toBe(section0?.end);
    expect(spanFor(map, ["skyLight", 0, 0])).toBeUndefined();

    const index = buildFieldMapIndex(map);
    if (section0) {
      const mid = Math.floor((section0.start + section0.end) / 2);
      expect(index.resolveByte(mid)).toMatchObject({
        kind: "field",
        path: ["skyLight", 0],
      });
    }
  });

  test("maps outgoing serverbound and handshake packets", () => {
    const handshakeParams = {
      protocolVersion: getProtocolVersion("1.20.4"),
      serverHost: "play.example.com",
      serverPort: 25565,
      nextState: 2,
    };
    const raw = serialize("1.20.4", "handshaking", "outgoing", "set_protocol", handshakeParams);
    const map = extract("1.20.4", "handshaking", "outgoing", raw);
    expect(map.header?.start).toBe(0);
    expect(bytesFor(map, ["protocolVersion"])).toEqual([1, 3]);
    expect(bytesFor(map, ["serverHost"])).toEqual([3, 20]);
    expect(bytesFor(map, ["serverPort"])).toEqual([20, 22]);
    expect(bytesFor(map, ["nextState"])).toEqual([22, 23]);

    const keepAliveRaw = serialize("1.20.4", "play", "outgoing", "keep_alive", {
      keepAliveId: 4242n,
    });
    const keepAliveMap = extract("1.20.4", "play", "outgoing", keepAliveRaw);
    expect(bytesFor(keepAliveMap, ["keepAliveId"])).toEqual([1, keepAliveRaw.length]);
  });

  test("parses the handshake shape across supported versions", () => {
    // 1.10-pre1 is a legacy alias NMP's serializer rejects for otherwise valid
    // data; it is covered by catalog tests rather than serialized here.
    const versions = SUPPORTED_VERSIONS.filter((version) => version !== "1.10-pre1");
    expect(versions.length).toBeGreaterThan(70);
    for (const version of versions) {
      const params = {
        protocolVersion: getProtocolVersion(version),
        serverHost: "play.example.com",
        serverPort: 25565,
        nextState: 2,
      };
      let raw: Buffer;
      try {
        raw = serialize(version, "handshaking", "outgoing", "set_protocol", params);
      } catch {
        // Some legacy aliases share protocol data NMP's serializer rejects.
        continue;
      }
      const map = extractPacketFieldMap({
        version,
        state: "handshaking",
        direction: "outgoing",
        raw,
      });
      expect(map, `no field map for ${version}`).not.toBeNull();
      if (!map) continue;
      const host = spanFor(map, ["serverHost"]);
      expect(host, `no serverHost span for ${version}`).toBeDefined();
      expect(map.header?.end).toBeGreaterThan(0);
      const nextState = spanFor(map, ["nextState"]);
      expect(nextState, `no nextState span for ${version}`).toBeDefined();
      if (nextState) expect(nextState.end).toBeLessThanOrEqual(raw.length);
    }
  });

  test("returns null for undecodable payloads or unknown versions", () => {
    expect(
      extractPacketFieldMap({
        version: "9.99.99",
        state: "play",
        direction: "incoming",
        raw: Buffer.from([0x00]),
      }),
    ).toBeNull();
    expect(
      extractPacketFieldMap({
        version: "1.20.4",
        state: "play",
        direction: "incoming",
        raw: Buffer.from([0xff, 0xff, 0xff]),
      }),
    ).toBeNull();
    expect(
      extractPacketFieldMap({
        version: "1.20.4",
        state: "play",
        direction: "incoming",
        raw: Buffer.alloc(0),
      }),
    ).toBeNull();
  });

  test("returns null for trailing-byte payloads whose stored data may be synthetic", () => {
    const raw = serialize("1.20.4", "play", "incoming", "position", {
      x: 1,
      y: 2,
      z: 3,
      yaw: 4,
      pitch: 5,
      flags: 0,
      teleportId: 7,
    });
    const withTrailing = Buffer.concat([raw, Buffer.from([0x00])]);
    expect(
      extractPacketFieldMap({
        version: "1.20.4",
        state: "play",
        direction: "incoming",
        raw: withTrailing,
      }),
    ).toBeNull();
  });
});

describe("field map helpers", () => {
  test("formats JSON paths and hex offsets", () => {
    expect(formatJsonPath([])).toBe("$");
    expect(formatJsonPath(["message", "extra", 2, "text"])).toBe(".message.extra[2].text");
    expect(formatJsonPath(["key with spaces", 0])).toBe('["key with spaces"][0]');
    expect(formatJsonPath(["a.b", "ok_name", "0"])).toBe('["a.b"].ok_name["0"]');
    expect(formatHexOffset(0)).toBe("0x000000");
    expect(formatHexOffset(0x000abc)).toBe("0x000abc");
    expect(formatHexOffset(0x123456)).toBe("0x123456");
  });

  test("resolves overlapping spans to the deepest field and handles gaps", () => {
    const map: PacketFieldMap = {
      header: { start: 0, end: 1 },
      spans: [
        { path: [], start: 1, end: 13 },
        { path: ["list"], start: 1, end: 13 },
        { path: ["list", 0], start: 2, end: 5 },
        { path: ["list", 0, "x"], start: 2, end: 3 },
        { path: ["list", 0, "y"], start: 3, end: 5 },
        { path: ["list", 1], start: 5, end: 10 },
        { path: ["tail"], start: 15, end: 17 },
      ],
      truncated: false,
    };
    const index = buildFieldMapIndex(map);
    expect(index.resolveByte(0)).toMatchObject({ kind: "packet_id" });
    expect(index.resolveByte(1)).toMatchObject({ kind: "field", path: ["list"] });
    expect(index.resolveByte(2)).toMatchObject({ kind: "field", path: ["list", 0, "x"] });
    expect(index.resolveByte(3)).toMatchObject({ kind: "field", path: ["list", 0, "y"] });
    expect(index.resolveByte(4)).toMatchObject({ kind: "field", path: ["list", 0, "y"] });
    expect(index.resolveByte(7)).toMatchObject({ kind: "field", path: ["list", 1] });
    // Byte 14 is uncovered (gap before tail) -> unmapped.
    expect(index.resolveByte(14)).toMatchObject({ kind: "unmapped" });
    expect(index.resolveByte(15)).toMatchObject({ kind: "field", path: ["tail"] });
    // Same-range container/leaf: deeper path wins; parent path resolves via fallback.
    expect(index.resolvePath(["list", 0, "x", "deeper"])).toMatchObject({
      path: ["list", 0, "x"],
      start: 2,
      end: 3,
    });
    expect(index.resolvePath(["list", 0])).toMatchObject({ start: 2, end: 5 });
    expect(index.resolvePath(["missing"])).toBeNull();

    const empty = buildFieldMapIndex(null);
    expect(empty.resolveByte(0)).toEqual({ kind: "unmapped", range: null });
    expect(empty.resolvePath([])).toBeNull();
  });
});

describe("PacketStore field maps", () => {
  test("computes lazily, caches per packet and stays out of summaries", () => {
    const raw = serialize("1.20.4", "play", "incoming", "position", {
      x: 1,
      y: 2,
      z: 3,
      yaw: 4,
      pitch: 5,
      flags: 0,
      teleportId: 7,
    });
    const store = new PacketStore({ batchDelayMs: 1000 });
    const summary = store.add({
      sessionId: 1,
      direction: "incoming",
      state: "play",
      version: "1.20.4",
      packetId: 0x3e,
      name: "position",
      data: { x: 1, y: 2, z: 3, yaw: 4, pitch: 5, flags: 0, teleportId: 7 },
      raw,
      timestamp: 1_700_000_000_000,
    });
    expect(summary).not.toHaveProperty("fieldMap");
    expect(store.getSummaries()[0]).not.toHaveProperty("fieldMap");

    const first = store.getFieldMap(summary.id);
    expect(first).not.toBeNull();
    expect(first?.header).toEqual({ start: 0, end: 1 });
    expect(first?.spans.some((span) => formatJsonPath(span.path) === ".teleportId")).toBe(true);
    expect(store.getFieldMap(summary.id)).toBe(first);
    expect(store.getFieldMap(999)).toBeNull();

    store.delete(summary.id);
    expect(store.getFieldMap(summary.id)).toBeNull();
    store.dispose();
  });

  test("stores null for packets that cannot be mapped", () => {
    const store = new PacketStore({ batchDelayMs: 1000 });
    const summary = store.add({
      sessionId: 1,
      direction: "incoming",
      state: "play",
      version: "1.20.4",
      packetId: 0x00,
      name: "keep_alive",
      data: {},
      raw: Buffer.from([0xff, 0xff, 0xff]),
      timestamp: 1_700_000_000_000,
    });
    expect(store.getFieldMap(summary.id)).toBeNull();
    expect(store.getFieldMap(summary.id)).toBeNull();
    store.dispose();
  });
});
