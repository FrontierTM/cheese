import { describe, expect, test } from "bun:test";
import {
  buildPacketRenderScene,
  hasDedicatedPacketRenderer,
  type PacketRenderInput,
  runsToPlainText,
} from "@shared/minecraft";
import { blockColorForName, blockNameForState } from "@shared/minecraft/blockPalette";
import { MAP_COLORS } from "@shared/minecraft/mapPalette";

function scene(
  input: Partial<PacketRenderInput> & Pick<PacketRenderInput, "name" | "data">,
): ReturnType<typeof buildPacketRenderScene> {
  return buildPacketRenderScene({
    version: "1.21.4",
    state: "play",
    direction: "incoming",
    ...input,
  });
}

function varInt(value: number): number[] {
  const bytes: number[] = [];
  let remaining = value >>> 0;
  do {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining > 0) byte |= 0x80;
    bytes.push(byte);
  } while (remaining > 0);
  return bytes;
}

function i16(value: number): number[] {
  const normalized = value & 0xffff;
  return [(normalized >> 8) & 0xff, normalized & 0xff];
}

function i32(value: number): number[] {
  const normalized = value >>> 0;
  return [
    (normalized >>> 24) & 0xff,
    (normalized >>> 16) & 0xff,
    (normalized >>> 8) & 0xff,
    normalized & 0xff,
  ];
}

function longBE(value: bigint): number[] {
  const bytes: number[] = [];
  for (let shift = 56n; shift >= 0n; shift -= 8n) {
    bytes.push(Number((value >> shift) & 0xffn));
  }
  return bytes;
}

function modernSection(
  states: readonly number[],
  bits: number,
  palette: readonly number[],
): number[] {
  const bytes: number[] = [...i16(states.filter((state) => state !== 0).length), bits];
  if (palette.length > 0) {
    bytes.push(...varInt(palette.length));
    for (const entry of palette) bytes.push(...varInt(entry));
  }
  const valuesPerLong = Math.floor(64 / bits);
  const longCount = Math.ceil(states.length / valuesPerLong);
  const paletteIndex = new Map(palette.map((state, index) => [state, index]));
  bytes.push(...varInt(longCount));
  for (let start = 0; start < states.length; start += valuesPerLong) {
    let word = 0n;
    for (let offset = 0; offset < valuesPerLong; offset += 1) {
      const state = states[start + offset] ?? 0;
      const value = paletteIndex.get(state) ?? 0;
      word |= BigInt(value) << BigInt(offset * bits);
    }
    bytes.push(...longBE(word));
  }
  return bytes;
}

function buildMapChunk1214(): Uint8Array {
  const bytes: number[] = [...varInt(0x28), ...i32(12), ...i32(-4)];
  bytes.push(0x0a, 0x00); // empty 1.20.2+ anonymousNbt compound
  const chunkData: number[] = [];
  for (let section = 0; section < 24; section += 1) {
    if (section === 8) {
      // Section index 8 spans world y 64..79. Put y=64 grass at (0,0) and
      // y=65 stone at (1,0), with the rest air.
      const states = new Array<number>(4096).fill(0);
      states[0] = 9; // grass_block at y=0,z=0,x=0
      states[1] = 1; // stone at y=0,z=0,x=1
      states[256] = 1; // stone at y=1,z=0,x=0
      chunkData.push(...modernSection(states, 2, [0, 1, 9]), 0, 1, 0);
    } else {
      // Single-value air container + single-value biome container.
      chunkData.push(0, 0, 0, 0, 0, 0, 1, 0);
    }
  }
  bytes.push(...varInt(chunkData.length), ...chunkData);
  bytes.push(0); // block entities
  return Uint8Array.from(bytes);
}

function buildLegacyChunk18(): Uint8Array {
  const bytes: number[] = [...varInt(0x21), ...i32(0), ...i32(0), 1];
  const bitMap = 1 << 4;
  bytes.push((bitMap >> 8) & 0xff, bitMap & 0xff);
  const data: number[] = [];
  for (let index = 0; index < 4096; index += 1) {
    const y = index >> 8;
    const state = y === 0 && index === 0 ? 32 : y === 0 ? 16 : 0;
    data.push(state & 0xff, (state >> 8) & 0xff);
  }
  data.push(...new Array(2048 + 2048).fill(0));
  data.push(...new Array(256).fill(1));
  bytes.push(...varInt(data.length), ...data);
  return Uint8Array.from(bytes);
}

describe("map, chunk, and entity packet render scenes", () => {
  test("resolves versioned block names and colors from the generated palette", () => {
    expect(blockNameForState("1.21.4", 9)).toBe("grass_block");
    expect(blockNameForState("1.21.4", 1)).toBe("stone");
    expect(blockNameForState("1.8.9", 32)).toBe("grass_block");
    expect(blockNameForState("1.12.2", 16)).toBe("stone");
    expect(blockNameForState("1.21.4", 999_999)).toBeNull();
    expect(blockColorForName("grass_block")).toBe(0x6a9c3f);
    expect(blockColorForName("water")).toBe(0x3f76e4);
  });

  test("renders map item pixels from raw bytes, decoded arrays, and icons", () => {
    const raw = Uint8Array.from([
      ...varInt(0x2d),
      5, // itemDamage
      1, // scale
      0, // locked
      0, // no icons
      2, // columns
      2, // rows
      1, // x
      2, // y
      4, // data length
      4,
      5,
      6,
      7,
    ]);
    const mapScene = scene({
      name: "map",
      raw,
      data: { itemDamage: 5, scale: 1, locked: false, columns: 2, rows: 2, x: 1, y: 2 },
    });
    expect(mapScene).toMatchObject({
      kind: "map",
      label: "Map #5",
      mapId: 5,
      scale: 1,
      locked: false,
      width: 128,
      height: 128,
      columns: 2,
      rows: 2,
      offsetX: 1,
      offsetY: 2,
      partial: true,
      hasPixelData: true,
      paintedPixels: 4,
    });
    if (mapScene.kind !== "map") throw new Error("expected map scene");
    const pixelAt = (x: number, y: number) => {
      const index = (y * 128 + x) * 4;
      return Array.from(mapScene.pixels.slice(index, index + 4));
    };
    expect(pixelAt(1, 2)).toEqual([
      (MAP_COLORS[4]! >> 16) & 0xff,
      (MAP_COLORS[4]! >> 8) & 0xff,
      MAP_COLORS[4]! & 0xff,
      255,
    ]);
    expect(pixelAt(2, 2)).toEqual([
      (MAP_COLORS[5]! >> 16) & 0xff,
      (MAP_COLORS[5]! >> 8) & 0xff,
      MAP_COLORS[5]! & 0xff,
      255,
    ]);
    expect(pixelAt(0, 0)).toEqual([0, 0, 0, 0]);
    expect(mapScene.note).toContain("2×2 pixel update at 1, 2");

    const fromDecoded = scene({
      name: "map",
      data: {
        itemDamage: 3,
        columns: 2,
        rows: 1,
        x: 0,
        y: 0,
        data: [4, 4],
        icons: [
          { directionAndType: (2 << 4) | 3, x: 10, z: 20 },
          {
            type: 0,
            x: 30,
            z: 40,
            direction: 4,
            displayName: { text: "Alex", color: "aqua" },
          },
        ],
      },
    });
    expect(fromDecoded).toMatchObject({ kind: "map", mapId: 3, paintedPixels: 2 });
    if (fromDecoded.kind !== "map") throw new Error("expected map scene");
    expect(fromDecoded.icons[0]).toMatchObject({
      type: "red_marker",
      x: 10,
      y: 20,
      rotation: 67.5,
    });
    expect(fromDecoded.icons[1]).toMatchObject({
      type: "player",
      x: 30,
      y: 40,
      rotation: 90,
      label: "Alex",
    });

    const metadataOnly = scene({
      name: "map",
      data: { itemDamage: 4, columns: 0, rows: 0, icons: [{ type: 0, x: 1, z: 1 }] },
    });
    expect(metadataOnly).toMatchObject({
      kind: "map",
      hasPixelData: false,
      columns: 0,
      rows: 0,
    });
    if (metadataOnly.kind === "map") expect(metadataOnly.note).toContain("no pixel data");
  });

  test("renders modern and legacy chunk sections", () => {
    const chunk = scene({
      name: "map_chunk",
      data: { x: 12, z: -4, blockEntities: [] },
      raw: buildMapChunk1214(),
    });
    expect(chunk).toMatchObject({
      kind: "chunk",
      label: "Chunk 12, -4",
      chunkX: 12,
      chunkZ: -4,
      minY: -64,
      sectionCount: 24,
      presentSections: 24,
      nonEmptySections: 1,
      hasBlockData: true,
    });
    if (chunk.kind !== "chunk") throw new Error("expected chunk scene");
    const origin = chunk.columns[0];
    expect(origin).toMatchObject({ x: 0, z: 0, height: 65, block: "stone" });
    const grass = chunk.columns[1];
    // Column (1, 0): y=64 is air, y=65 is stone? Wait (1,0) has stone at y=64
    // and (0,0) has grass at y=64 plus stone at y=65 above it.
    expect(origin?.height).toBe(65);
    expect(grass).toMatchObject({ x: 1, z: 0, height: 64, block: "stone" });
    expect(chunk.blockCounts[0]).toMatchObject({ block: "stone", count: 2 });
    expect(chunk.note).toContain("1/24 non-empty sections");

    const legacy = scene({
      version: "1.8.9",
      name: "map_chunk",
      data: { x: 0, z: 0 },
      raw: buildLegacyChunk18(),
    });
    expect(legacy).toMatchObject({
      kind: "chunk",
      chunkX: 0,
      chunkZ: 0,
      minY: 0,
      sectionCount: 16,
      presentSections: 1,
      nonEmptySections: 1,
      hasBlockData: true,
    });
    if (legacy.kind !== "chunk") throw new Error("expected legacy chunk scene");
    expect(legacy.columns.find((column) => column.height !== null)).toMatchObject({
      x: 0,
      z: 0,
      height: 64,
      block: "grass_block",
      color: "#6a9c3f",
    });

    const fallback = scene({ name: "map_chunk", data: { x: 3, z: 4 } });
    expect(fallback).toMatchObject({
      kind: "chunk",
      chunkX: 3,
      chunkZ: 4,
      hasBlockData: false,
    });
    if (fallback.kind === "chunk") expect(fallback.reason).toContain("Raw chunk bytes");
  });

  test("renders entity spawn, update, metadata, equipment, and removal packets", () => {
    const spawned = scene({
      name: "spawn_entity",
      data: {
        entityId: 142,
        type: 143,
        x: 128.5,
        y: 72,
        z: -64.5,
        yaw: 64,
        pitch: -64,
        velocity: { x: 8000, y: 0, z: -4000 },
        metadata: [
          {
            key: 2,
            type: "optional_component",
            value: { text: "Shambler", color: "green" },
          },
          { key: 3, type: "boolean", value: true },
        ],
      },
      entities: {
        spawns: [{ key: "e:142", type: "zombie" }],
      },
    });
    expect(spawned).toMatchObject({
      kind: "entity",
      label: "Zombie spawned",
      action: "spawn",
      entityId: 142,
      entityType: "zombie",
      entityName: "Shambler",
      position: { x: 128.5, y: 72, z: -64.5 },
      velocity: { x: 1, y: 0, z: -0.5 },
    });
    if (spawned.kind !== "entity") throw new Error("expected entity scene");
    expect(spawned.rotation).toEqual({ yaw: 90, pitch: -90, headYaw: null });
    expect(spawned.nameRuns && runsToPlainText(spawned.nameRuns)).toBe("Shambler");
    expect(spawned.metadata[0]).toMatchObject({ label: "Custom name", value: "Shambler" });
    expect(spawned.note).not.toContain("Zombie spawned");
    expect(spawned.note).toContain("entity #142");

    const player = scene({
      version: "1.8.9",
      name: "named_entity_spawn",
      data: {
        entityId: 7,
        playerUUID: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        x: 20552,
        y: 2048,
        z: -1024,
        yaw: 128,
        pitch: 0,
      },
      entities: {
        spawns: [
          {
            key: "e:7",
            type: "player",
            uuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
          },
        ],
        playerSkins: [
          {
            uuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
            name: "Alex",
            skinUrl: "https://textures.minecraft.net/texture/example",
            slim: true,
          },
        ],
      },
    });
    expect(player).toMatchObject({
      kind: "entity",
      action: "spawn",
      entityType: "player",
      playerName: "Alex",
      skinUrl: "https://textures.minecraft.net/texture/example",
      slim: true,
    });
    if (player.kind !== "entity") throw new Error("expected player scene");
    expect(player.position).toEqual({ x: 642.25, y: 64, z: -32 });
    expect(player.rotation.yaw).toBe(180);

    const metadata = scene({
      name: "entity_metadata",
      data: {
        entityId: 51,
        metadata: [
          { key: 2, type: "optional_component", value: { text: "Real Zombie" } },
          { key: 8, type: "item_stack", value: { itemId: 5, itemCount: 2 } },
        ],
      },
    });
    expect(metadata).toMatchObject({ kind: "entity", action: "update", entityId: 51 });
    if (metadata.kind !== "entity") throw new Error("expected metadata scene");
    expect(metadata.entityName).toBe("Real Zombie");
    expect(metadata.metadata[1]).toMatchObject({ value: "item:5 x2" });

    const moved = scene({
      name: "entity_move_look",
      data: { entityId: 9, dX: 4096, dY: -2048, dZ: 1024, yaw: 64, pitch: -32, onGround: true },
    });
    expect(moved).toMatchObject({
      kind: "entity",
      action: "update",
      delta: { x: 1, y: -0.5, z: 0.25 },
    });
    if (moved.kind !== "entity") throw new Error("expected move scene");
    expect(moved.rotation).toEqual({ yaw: 90, pitch: -45, headYaw: null });
    expect(moved.onGround).toBe(true);

    const legacyMove = scene({
      version: "1.8.9",
      name: "rel_entity_move",
      data: { entityId: 9, dX: 32, dY: -16, dZ: 0, onGround: false },
    });
    expect(legacyMove).toMatchObject({ delta: { x: 1, y: -0.5, z: 0 } });

    const teleport = scene({
      name: "entity_teleport",
      data: { entityId: 9, x: 1, y: 2, z: 3, yaw: 90, pitch: -30, onGround: false },
    });
    expect(teleport).toMatchObject({
      kind: "entity",
      position: { x: 1, y: 2, z: 3 },
    });
    if (teleport.kind !== "entity") throw new Error("expected teleport scene");
    expect(teleport.rotation).toMatchObject({ yaw: 90, pitch: -30 });

    const equipment = scene({
      name: "entity_equipment",
      data: {
        entityId: 12,
        equipments: [
          { slot: 0, item: { itemId: 310, itemCount: 1 } },
          { slot: 4, item: { itemId: 312, itemCount: 1 } },
        ],
      },
    });
    expect(equipment).toMatchObject({ kind: "entity", entityId: 12 });
    if (equipment.kind !== "entity") throw new Error("expected equipment scene");
    expect(equipment.equipment).toEqual([
      { slot: "Main hand", item: "item:310" },
      { slot: "Chestplate", item: "item:312" },
    ]);

    const removed = scene({
      name: "entity_destroy",
      data: { entityIds: [3, 7] },
    });
    expect(removed).toMatchObject({
      kind: "entity",
      action: "remove",
      removedIds: [3, 7],
      label: "Entities removed (2)",
    });

    for (const name of [
      "map",
      "map_chunk",
      "unload_chunk",
      "spawn_entity",
      "named_entity_spawn",
      "entity_metadata",
      "entity_velocity",
      "rel_entity_move",
      "entity_teleport",
      "entity_destroy",
    ]) {
      expect(hasDedicatedPacketRenderer(name, "incoming"), name).toBe(true);
    }
    expect(hasDedicatedPacketRenderer("keep_alive", "incoming")).toBe(false);
  });
});
