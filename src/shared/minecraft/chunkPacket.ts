import { ByteReader, skipAnonymousNbt, skipNbt } from "./binary";
import { blockColorForName, blockNameForState, isAirBlockName } from "./blockPalette";
import { field, finiteNumber, type UnknownRecord } from "./fields";
import type { ChunkColumnRender, ChunkRenderScene } from "./packetScene";
import { chunkFormatFamily, isMinecraftVersionAtLeast } from "./version";

const SECTION_VOLUME = 4096;
const LEGACY_SECTION_BLOCKS_BYTES = 8192;
const LEGACY_SECTION_LIGHT_BYTES = 2048;
const MAX_SECTIONS = 32;

interface ParsedSection {
  index: number;
  states: Uint32Array;
}

interface ChunkAccumulator {
  version: string;
  topRelY: Int16Array;
  topBlock: (string | null)[];
  topColor: Uint32Array;
  counts: Map<string, number>;
  nameCache: Map<number, string | null>;
  colorCache: Map<string, number>;
  nonEmptySections: number;
}

function createAccumulator(version: string): ChunkAccumulator {
  const topBlock: (string | null)[] = Array.from({ length: 256 }, () => null);
  return {
    version,
    topRelY: new Int16Array(256).fill(-0x8000),
    topBlock,
    topColor: new Uint32Array(256),
    counts: new Map(),
    nameCache: new Map(),
    colorCache: new Map(),
    nonEmptySections: 0,
  };
}

function applySection(accumulator: ChunkAccumulator, section: ParsedSection): void {
  const { version, nameCache, colorCache, counts, topRelY, topBlock, topColor } = accumulator;
  let foundAny = false;
  for (let y = 0; y < 16; y += 1) {
    for (let z = 0; z < 16; z += 1) {
      for (let x = 0; x < 16; x += 1) {
        const index = (y << 8) | (z << 4) | x;
        const stateId = section.states[index] ?? 0;
        if (stateId === 0) continue;
        let name = nameCache.get(stateId);
        if (name === undefined) {
          name = blockNameForState(version, stateId);
          nameCache.set(stateId, name);
        }
        if (isAirBlockName(name)) continue;
        const blockName = name ?? `state_${stateId}`;
        foundAny = true;
        counts.set(blockName, (counts.get(blockName) ?? 0) + 1);
        const relativeY = section.index * 16 + y;
        const column = (z << 4) | x;
        if (relativeY > (topRelY[column] ?? -0x8000)) {
          topRelY[column] = relativeY;
          topBlock[column] = blockName;
          let color = colorCache.get(blockName);
          if (color === undefined) {
            color = blockColorForName(blockName);
            colorCache.set(blockName, color);
          }
          topColor[column] = color;
        }
      }
    }
  }
  if (foundAny) accumulator.nonEmptySections += 1;
}

function bitsSetIndices(bitMap: number, maxBits: number): number[] {
  const indices: number[] = [];
  for (let index = 0; index < maxBits; index += 1) {
    if ((bitMap & (1 << index)) !== 0) indices.push(index);
  }
  return indices;
}

function longBitsSetIndices(words: Uint32Array, maxBits = 64): number[] {
  const indices: number[] = [];
  for (let bit = 0; bit < maxBits; bit += 1) {
    const wordIndex = Math.floor(bit / 32);
    const offset = bit % 32;
    const word = words[wordIndex] ?? 0;
    if (((word >>> offset) & 1) !== 0) indices.push(bit);
  }
  return indices;
}

/** Decode an old (spanning) 64-bit packed bit array value. */
function readSpanValue(words: Uint32Array, bits: number, index: number): number {
  if (bits <= 0) return 0;
  const mask = bits >= 32 ? 0xffffffff : (1 << bits) - 1;
  const bitIndex = index * bits;
  const wordIndex = Math.floor(bitIndex / 32);
  const offset = bitIndex % 32;
  let result = (words[wordIndex] ?? 0) >>> offset;
  if (offset + bits > 32) {
    result |= (words[wordIndex + 1] ?? 0) << (32 - offset);
  }
  return result & mask;
}

/** Decode a modern (non-spanning) 64-bit packed bit array value. */
function readNonSpanValue(words: Uint32Array, bits: number, index: number): number {
  if (bits <= 0) return 0;
  const mask = bits >= 32 ? 0xffffffff : (1 << bits) - 1;
  const valuesPerLong = Math.floor(64 / bits);
  const longIndex = Math.floor(index / valuesPerLong);
  const offset = (index % valuesPerLong) * bits;
  const low = words[longIndex * 2] ?? 0;
  const high = words[longIndex * 2 + 1] ?? 0;
  let result: number;
  if (offset < 32) {
    result = low >>> offset;
    if (offset + bits > 32) result |= high << (32 - offset);
  } else {
    result = high >>> (offset - 32);
  }
  return result & mask;
}

function decodeLegacyStateSection(
  bytes: Uint8Array,
  offset: number,
  sectionIndex: number,
): ParsedSection {
  const states = new Uint32Array(SECTION_VOLUME);
  for (let index = 0; index < SECTION_VOLUME; index += 1) {
    const cursor = offset + index * 2;
    const low = bytes[cursor] ?? 0;
    const high = bytes[cursor + 1] ?? 0;
    states[index] = low | (high << 8);
  }
  return { index: sectionIndex, states };
}

function readLegacy113Section(reader: ByteReader, sectionIndex: number): ParsedSection {
  const bits = reader.u8();
  let palette: number[] | null = null;
  if (bits <= 8) {
    const paletteLength = reader.varInt();
    palette = [];
    for (let index = 0; index < paletteLength; index += 1) {
      palette.push(reader.varInt());
    }
  }
  const longCount = reader.varInt();
  if (longCount < 0 || longCount > 16384) throw new Error("Invalid chunk long array length");
  const words = reader.readLongWords(longCount);
  const states = new Uint32Array(SECTION_VOLUME);
  if (bits === 0 && palette && palette.length > 0) {
    const single = palette[0] ?? 0;
    states.fill(single);
  } else {
    for (let index = 0; index < SECTION_VOLUME; index += 1) {
      const raw = readSpanValue(words, bits, index);
      states[index] = palette ? (palette[raw] ?? 0) : raw;
    }
  }
  return { index: sectionIndex, states };
}

function readLegacy113ChunkData(
  bytes: Uint8Array,
  sectionIndices: readonly number[],
  skyLight: boolean,
  fullChunk: boolean,
): { sections: ParsedSection[]; biomes: number[] } | null {
  try {
    const reader = new ByteReader(bytes);
    const sections: ParsedSection[] = [];
    for (const sectionIndex of sectionIndices) {
      sections.push(readLegacy113Section(reader, sectionIndex));
      reader.skip(LEGACY_SECTION_LIGHT_BYTES);
      if (skyLight) reader.skip(LEGACY_SECTION_LIGHT_BYTES);
    }
    const biomes: number[] = [];
    if (fullChunk) {
      const count = Math.min(256, Math.floor(reader.remaining / 4));
      for (let index = 0; index < count; index += 1) {
        const biome = reader.i32();
        if (biomes.length < 32 && !biomes.includes(biome)) biomes.push(biome);
      }
    }
    if (reader.remaining !== 0) return null;
    return { sections, biomes };
  } catch {
    return null;
  }
}

/** Legacy 1.14–1.17 section container (solid count + spanning palette array). */
function readLegacyPaletteSection(reader: ByteReader, sectionIndex: number): ParsedSection {
  const solidBlockCount = reader.i16();
  void solidBlockCount;
  const bits = reader.u8();
  let palette: number[] | null = null;
  if (bits <= 8) {
    const paletteLength = reader.varInt();
    if (paletteLength < 0 || paletteLength > 65536) {
      throw new Error("Invalid chunk palette length");
    }
    palette = [];
    for (let index = 0; index < paletteLength; index += 1) {
      palette.push(reader.varInt());
    }
  }
  const longCount = reader.varInt();
  if (longCount < 0 || longCount > 16384) throw new Error("Invalid chunk long array length");
  const words = reader.readLongWords(longCount);
  const states = new Uint32Array(SECTION_VOLUME);
  if (bits === 0 && palette && palette.length > 0) {
    states.fill(palette[0] ?? 0);
  } else {
    for (let index = 0; index < SECTION_VOLUME; index += 1) {
      const raw = readSpanValue(words, bits, index);
      states[index] = palette ? (palette[raw] ?? 0) : raw;
    }
  }
  return { index: sectionIndex, states };
}

interface ModernContainer {
  single: number | null;
  palette: number[] | null;
  words: Uint32Array | null;
  bits: number;
}

function readModernContainer(
  reader: ByteReader,
  capacity: number,
  noSizePrefix: boolean,
): ModernContainer {
  const bits = reader.u8();
  if (bits > 16) throw new Error(`Invalid palette bits per value ${bits}`);
  if (bits === 0) {
    const single = reader.varInt();
    if (!noSizePrefix) reader.u8();
    return { single, palette: null, words: null, bits: 0 };
  }
  const valuesPerLong = Math.floor(64 / bits);
  if (valuesPerLong <= 0) throw new Error(`Invalid palette bits per value ${bits}`);
  if (bits <= 8) {
    const paletteLength = reader.varInt();
    if (paletteLength < 0 || paletteLength > 65536) {
      throw new Error("Invalid palette length");
    }
    const palette: number[] = [];
    for (let index = 0; index < paletteLength; index += 1) {
      palette.push(reader.varInt());
    }
    const longCount = noSizePrefix ? Math.ceil(capacity / valuesPerLong) : reader.varInt();
    if (longCount < 0 || longCount > 16384) throw new Error("Invalid palette data length");
    const words = reader.readLongWords(longCount);
    return { single: null, palette, words, bits };
  }
  const longCount = noSizePrefix ? Math.ceil(capacity / valuesPerLong) : reader.varInt();
  if (longCount < 0 || longCount > 16384) throw new Error("Invalid direct palette data length");
  const words = reader.readLongWords(longCount);
  return { single: null, palette: null, words, bits };
}

function decodeModernBlockStates(container: ModernContainer, sectionIndex: number): ParsedSection {
  const states = new Uint32Array(SECTION_VOLUME);
  if (container.bits === 0) {
    states.fill(container.single ?? 0);
    return { index: sectionIndex, states };
  }
  const words = container.words ?? new Uint32Array(0);
  const palette = container.palette;
  for (let index = 0; index < SECTION_VOLUME; index += 1) {
    const raw = readNonSpanValue(words, container.bits, index);
    states[index] = palette ? (palette[raw] ?? 0) : raw;
  }
  return { index: sectionIndex, states };
}

function collectContainerIds(container: ModernContainer, target: number[]): void {
  if (container.single !== null) {
    if (target.length < 32 && !target.includes(container.single)) target.push(container.single);
    return;
  }
  if (container.palette) {
    for (const id of container.palette) {
      if (target.length >= 32) return;
      if (!target.includes(id)) target.push(id);
    }
  }
}

function readChunkHeader(
  reader: ByteReader,
  version: string,
  family: ReturnType<typeof chunkFormatFamily>,
  record: UnknownRecord,
): {
  chunkX: number;
  chunkZ: number;
  sectionIndices: number[];
  chunkData: Uint8Array;
  biomes: number[];
  groundUp: boolean;
  compressed1_7?: boolean;
} {
  void record;
  const chunkX = reader.i32();
  const chunkZ = reader.i32();
  const biomes: number[] = [];

  if (family === "1.7") {
    reader.bool();
    reader.u16();
    reader.u16();
    const length = reader.i32();
    if (length > 0) reader.skip(length);
    return {
      chunkX,
      chunkZ,
      sectionIndices: [],
      chunkData: new Uint8Array(0),
      biomes,
      groundUp: true,
      compressed1_7: true,
    };
  }

  if (family === "1.8" || family === "1.9-1.12") {
    const groundUp = reader.bool();
    const bitMap = family === "1.8" ? reader.u16() : reader.varInt();
    const length = reader.varInt();
    const chunkData = reader.bytesSlice(length);
    return {
      chunkX,
      chunkZ,
      sectionIndices: bitsSetIndices(bitMap, 16),
      chunkData,
      biomes,
      groundUp,
    };
  }

  if (family === "1.13") {
    const groundUp = reader.bool();
    const bitMap = reader.varInt();
    const length = reader.varInt();
    const chunkData = reader.bytesSlice(length);
    return {
      chunkX,
      chunkZ,
      sectionIndices: bitsSetIndices(bitMap, 16),
      chunkData,
      biomes,
      groundUp,
    };
  }

  if (family === "1.14") {
    const groundUp = reader.bool();
    const bitMap = reader.varInt();
    skipNbt(reader);
    const length = reader.varInt();
    const chunkData = reader.bytesSlice(length);
    return {
      chunkX,
      chunkZ,
      sectionIndices: bitsSetIndices(bitMap, 16),
      chunkData,
      biomes,
      groundUp,
    };
  }

  if (family === "1.15") {
    const groundUp = reader.bool();
    const bitMap = reader.varInt();
    skipNbt(reader);
    if (groundUp) {
      // 1024 fixed i32 biome ids.
      for (let index = 0; index < 1024; index += 1) {
        const biome = reader.i32();
        if (biomes.length < 32 && !biomes.includes(biome)) biomes.push(biome);
      }
    }
    const length = reader.varInt();
    const chunkData = reader.bytesSlice(length);
    return {
      chunkX,
      chunkZ,
      sectionIndices: bitsSetIndices(bitMap, 16),
      chunkData,
      biomes,
      groundUp,
    };
  }

  if (family === "1.16") {
    const groundUp = reader.bool();
    const hasIgnoreOldData = !isMinecraftVersionAtLeast(version, "1.16.2");
    if (hasIgnoreOldData) reader.bool();
    const bitMap = reader.varInt();
    skipNbt(reader);
    if (groundUp) {
      if (!isMinecraftVersionAtLeast(version, "1.16.2")) {
        for (let index = 0; index < 1024; index += 1) {
          const biome = reader.i32();
          if (biomes.length < 32 && !biomes.includes(biome)) biomes.push(biome);
        }
      } else {
        const count = reader.varInt();
        for (let index = 0; index < count; index += 1) {
          const biome = reader.varInt();
          if (biomes.length < 32 && !biomes.includes(biome)) biomes.push(biome);
        }
      }
    }
    const length = reader.varInt();
    const chunkData = reader.bytesSlice(length);
    return {
      chunkX,
      chunkZ,
      sectionIndices: bitsSetIndices(bitMap, 16),
      chunkData,
      biomes,
      groundUp,
    };
  }

  if (family === "1.17") {
    const bitMapCount = reader.varInt();
    const bitMapWords = reader.readLongWords(bitMapCount);
    skipNbt(reader);
    const biomeCount = reader.varInt();
    for (let index = 0; index < biomeCount; index += 1) {
      const biome = reader.varInt();
      if (biomes.length < 32 && !biomes.includes(biome)) biomes.push(biome);
    }
    const length = reader.varInt();
    const chunkData = reader.bytesSlice(length);
    return {
      chunkX,
      chunkZ,
      sectionIndices: longBitsSetIndices(bitMapWords, 24),
      chunkData,
      biomes,
      groundUp: true,
    };
  }

  // 1.18+
  if (family === "1.18-1.21.4") {
    if (isMinecraftVersionAtLeast(version, "1.20.2")) skipAnonymousNbt(reader);
    else skipNbt(reader);
  } else {
    // 1.21.5+ heightmaps array: [{ type: varint, data: long[] }]
    const count = reader.varInt();
    for (let index = 0; index < count; index += 1) {
      reader.varInt();
      const longCount = reader.varInt();
      reader.skip(longCount * 8);
    }
  }
  const length = reader.varInt();
  const chunkData = reader.bytesSlice(length);
  return { chunkX, chunkZ, sectionIndices: [], chunkData, biomes, groundUp: true };
}

function buildSceneFromAccumulator(
  accumulator: ChunkAccumulator,
  base: {
    chunkX: number;
    chunkZ: number;
    minY: number;
    sectionCount: number;
    presentSections: number;
    biomeIds: number[];
    blockEntities: number;
    rawBytes: number;
  },
): ChunkRenderScene {
  const columns: ChunkColumnRender[] = [];
  for (let z = 0; z < 16; z += 1) {
    for (let x = 0; x < 16; x += 1) {
      const index = (z << 4) | x;
      const block = accumulator.topBlock[index] ?? null;
      if (!block) {
        columns.push({ x, z, height: null, block: null, color: null });
        continue;
      }
      const color = accumulator.topColor[index] ?? 0x888888;
      columns.push({
        x,
        z,
        height: (accumulator.topRelY[index] ?? 0) + base.minY,
        block,
        color: `#${color.toString(16).padStart(6, "0")}`,
      });
    }
  }
  const surfaceCounts = new Map<string, number>();
  for (const block of accumulator.topBlock) {
    if (!block) continue;
    surfaceCounts.set(block, (surfaceCounts.get(block) ?? 0) + 1);
  }
  const blockCounts = [...surfaceCounts.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 8)
    .map(([block, count]) => {
      let color = accumulator.colorCache.get(block);
      if (color === undefined) {
        color = blockColorForName(block);
        accumulator.colorCache.set(block, color);
      }
      return { block, count, color: `#${color.toString(16).padStart(6, "0")}` };
    });
  const totalBlocks = [...accumulator.counts.values()].reduce((sum, count) => sum + count, 0);

  const parts = [
    `${accumulator.nonEmptySections}/${base.sectionCount} non-empty section${base.sectionCount === 1 ? "" : "s"}`,
    `${totalBlocks} blocks`,
  ];
  if (base.blockEntities > 0) {
    parts.push(`${base.blockEntities} block entit${base.blockEntities === 1 ? "y" : "ies"}`);
  }
  if (blockCounts.length > 0) {
    parts.push(
      `surface: ${blockCounts
        .slice(0, 3)
        .map((entry) => `${entry.block} ${entry.count}`)
        .join(", ")}`,
    );
  }
  return {
    kind: "chunk",
    label: `Chunk ${base.chunkX}, ${base.chunkZ}`,
    note: `${parts.join(" · ")}.`,
    chunkX: base.chunkX,
    chunkZ: base.chunkZ,
    minY: base.minY,
    sectionCount: base.sectionCount,
    presentSections: base.presentSections,
    nonEmptySections: accumulator.nonEmptySections,
    columns,
    blockCounts,
    biomeIds: base.biomeIds,
    blockEntities: base.blockEntities,
    hasBlockData: true,
    rawBytes: base.rawBytes,
  };
}

function emptyChunkScene(
  chunkX: number,
  chunkZ: number,
  biomeIds: number[],
  blockEntities: number,
  rawBytes: number,
  reason: string,
): ChunkRenderScene {
  const columns: ChunkColumnRender[] = [];
  for (let z = 0; z < 16; z += 1) {
    for (let x = 0; x < 16; x += 1) {
      columns.push({ x, z, height: null, block: null, color: null });
    }
  }
  return {
    kind: "chunk",
    label: `Chunk ${chunkX}, ${chunkZ}`,
    note: `${reason} · chunk ${chunkX}, ${chunkZ}.`,
    chunkX,
    chunkZ,
    minY: 0,
    sectionCount: 0,
    presentSections: 0,
    nonEmptySections: 0,
    columns,
    blockCounts: [],
    biomeIds,
    blockEntities,
    hasBlockData: false,
    rawBytes,
    reason,
  };
}

export interface ChunkPacketSceneInput {
  version: string;
  name: string;
  record: UnknownRecord;
  raw?: Uint8Array;
}

/** Build an isometric chunk preview from a decoded map_chunk packet and raw bytes. */
export function buildChunkScene(input: ChunkPacketSceneInput): ChunkRenderScene | null {
  const { record, raw, version, name } = input;
  if (name !== "map_chunk" && name !== "map_chunk_bulk") return null;
  const decodedX = finiteNumber(field(record, "x", "chunkX"));
  const decodedZ = finiteNumber(field(record, "z", "chunkZ"));
  const biomesField = field(record, "biomes");
  const decodedBiomes: number[] = [];
  if (Array.isArray(biomesField)) {
    for (const entry of biomesField) {
      const numeric = finiteNumber(entry);
      if (numeric !== null && decodedBiomes.length < 32 && !decodedBiomes.includes(numeric)) {
        decodedBiomes.push(Math.trunc(numeric));
      }
    }
  }
  const blockEntitiesField = field(record, "blockEntities");
  const blockEntities = Array.isArray(blockEntitiesField) ? blockEntitiesField.length : 0;
  const rawBytes = raw?.length ?? 0;

  if (name === "map_chunk_bulk") {
    return emptyChunkScene(
      Math.trunc(decodedX ?? 0),
      Math.trunc(decodedZ ?? 0),
      decodedBiomes,
      blockEntities,
      rawBytes,
      "Bulk chunk packets are not decoded into individual chunk sections here",
    );
  }

  if (!raw || raw.length === 0) {
    return emptyChunkScene(
      Math.trunc(decodedX ?? 0),
      Math.trunc(decodedZ ?? 0),
      decodedBiomes,
      blockEntities,
      0,
      "Raw chunk bytes are unavailable; reopen the packet to load the full payload",
    );
  }

  const family = chunkFormatFamily(version);
  const failure = (message: string) =>
    emptyChunkScene(
      Math.trunc(decodedX ?? 0),
      Math.trunc(decodedZ ?? 0),
      decodedBiomes,
      blockEntities,
      rawBytes,
      `Could not decode chunk data (${message})`,
    );
  try {
    const reader = new ByteReader(raw);
    reader.varInt(); // packet id
    const header = readChunkHeader(reader, version, family, record);
    if (header.compressed1_7) {
      return emptyChunkScene(
        header.chunkX,
        header.chunkZ,
        decodedBiomes,
        blockEntities,
        rawBytes,
        "1.7 chunk payloads are zlib-compressed and cannot be previewed synchronously",
      );
    }
    const accumulator = createAccumulator(version);
    const biomes = [...decodedBiomes];
    for (const biome of header.biomes) {
      if (biomes.length < 32 && !biomes.includes(biome)) biomes.push(biome);
    }
    let sectionCount = 0;
    let presentSections = 0;
    let minY = 0;

    if (family === "1.8" || family === "1.9-1.12") {
      const sections = header.sectionIndices;
      presentSections = sections.length;
      sectionCount = 16;
      const biomeBytes = family === "1.8" ? 256 : 256;
      let skyLight = true;
      const withSkyLength =
        sections.length * (LEGACY_SECTION_BLOCKS_BYTES + LEGACY_SECTION_LIGHT_BYTES * 2);
      const withoutSkyLength =
        sections.length * (LEGACY_SECTION_BLOCKS_BYTES + LEGACY_SECTION_LIGHT_BYTES);
      const length = header.chunkData.length;
      if (length === withoutSkyLength || length === withoutSkyLength + biomeBytes) {
        skyLight = false;
      } else if (length === withSkyLength || length === withSkyLength + biomeBytes) {
        skyLight = true;
      }
      let offset = 0;
      for (const sectionIndex of sections) {
        const section = decodeLegacyStateSection(header.chunkData, offset, sectionIndex);
        applySection(accumulator, section);
        offset +=
          LEGACY_SECTION_BLOCKS_BYTES +
          LEGACY_SECTION_LIGHT_BYTES +
          (skyLight ? LEGACY_SECTION_LIGHT_BYTES : 0);
      }
      if (header.groundUp) {
        const remainingBiomes = header.chunkData.subarray(offset, offset + biomeBytes);
        for (const biome of remainingBiomes) {
          if (biomes.length < 32 && !biomes.includes(biome)) biomes.push(biome);
        }
      }
    } else if (family === "1.13") {
      const sections = header.sectionIndices;
      presentSections = sections.length;
      sectionCount = 16;
      const fullChunk = header.groundUp;
      const withSky = readLegacy113ChunkData(header.chunkData, sections, true, fullChunk);
      const withoutSky = readLegacy113ChunkData(header.chunkData, sections, false, fullChunk);
      const parsed = withSky ?? withoutSky;
      if (!parsed) return failure("Could not decode 1.13 chunk sections");
      for (const section of parsed.sections) applySection(accumulator, section);
      for (const biome of parsed.biomes) {
        if (biomes.length < 32 && !biomes.includes(biome)) biomes.push(biome);
      }
    } else if (family === "1.14" || family === "1.15" || family === "1.16" || family === "1.17") {
      const sectionReader = new ByteReader(header.chunkData);
      presentSections = header.sectionIndices.length;
      sectionCount = 16;
      for (const sectionIndex of header.sectionIndices) {
        const section = readLegacyPaletteSection(sectionReader, sectionIndex);
        applySection(accumulator, section);
      }
      if (family === "1.14" && header.groundUp && sectionReader.remaining >= 1024) {
        for (let index = 0; index < 256; index += 1) {
          const biome = sectionReader.i32();
          if (biomes.length < 32 && !biomes.includes(biome)) biomes.push(biome);
        }
      }
    } else {
      // 1.18+
      const noSizePrefix = family === "1.21.5+";
      const hasFluidCount = isMinecraftVersionAtLeast(version, "26.1");
      const sectionReader = new ByteReader(header.chunkData);
      const sections: ParsedSection[] = [];
      while (sectionReader.remaining > 0 && sections.length < MAX_SECTIONS) {
        try {
          sectionReader.i16(); // solid block count
          if (hasFluidCount) sectionReader.i16(); // fluid count
          const blockContainer = readModernContainer(sectionReader, SECTION_VOLUME, noSizePrefix);
          const biomeContainer = readModernContainer(sectionReader, 64, noSizePrefix);
          collectContainerIds(biomeContainer, biomes);
          sections.push(decodeModernBlockStates(blockContainer, sections.length));
        } catch {
          if (sections.length === 0) {
            return failure("Could not decode modern chunk section containers");
          }
          break;
        }
      }
      sectionCount = sections.length;
      presentSections = sections.length;
      minY = sectionCount >= 20 ? -64 : 0;
      for (const section of sections) applySection(accumulator, section);
    }

    return buildSceneFromAccumulator(accumulator, {
      chunkX: header.chunkX,
      chunkZ: header.chunkZ,
      minY,
      sectionCount,
      presentSections,
      biomeIds: biomes,
      blockEntities,
      rawBytes,
    });
  } catch (error) {
    return failure(error instanceof Error ? error.message : String(error));
  }
}
