/**
 * Generates the compact block name/color lookup used by the packet Render tab.
 *
 * minecraft-data stores block state ids per version (20-30k each across dozens
 * of versions). For rendering chunks we only need state id -> block name and a
 * representative top color. This script deduplicates identical block tables,
 * canonicalizes legacy block names, derives colors from the vanilla 1.21.4
 * block textures, and writes a small varint/base64 table.
 *
 * Run with: bun run scripts/generate-block-palette.ts
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import minecraftData from "minecraft-data";
import { PNG } from "pngjs";
import { SUPPORTED_VERSIONS } from "@/main/protocol/catalog";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const assetsRoot = resolve(
  projectRoot,
  "node_modules/minecraft-assets/minecraft-assets/data/1.21.4",
);
const target = resolve(projectRoot, "src/shared/minecraft/blockPaletteData.ts");

const BLOCK_NAME_ALIASES: Record<string, string> = {
  "grass block": "grass_block",
  "wood planks": "oak_planks",
  wood: "oak_wood",
  leaves: "oak_leaves",
  leaves2: "dark_oak_leaves",
  log: "oak_log",
  log2: "dark_oak_log",
  planks: "oak_planks",
  sapling: "oak_sapling",
  "flowing water": "water",
  "stationary water": "water",
  flowing_water: "water",
  stationary_water: "water",
  "flowing lava": "lava",
  "stationary lava": "lava",
  flowing_lava: "lava",
  stationary_lava: "lava",
  grass: "grass_block",
  tallgrass: "short_grass",
  double_plant: "tall_grass",
  large_flowers: "sunflower",
  yellow_flower: "dandelion",
  red_flower: "poppy",
  deadbush: "dead_bush",
  dead_bush: "dead_bush",
  reeds: "sugar_cane",
  waterlily: "lily_pad",
  huge_mushroom: "brown_mushroom_block",
  brown_mushroom_block: "brown_mushroom_block",
  red_mushroom_block: "red_mushroom_block",
  "brown mushroom": "brown_mushroom",
  "red mushroom": "red_mushroom",
  rose: "poppy",
  stonebrick: "stone_bricks",
  brick: "bricks",
  brick_block: "bricks",
  nether_brick: "nether_bricks",
  red_nether_brick: "red_nether_bricks",
  end_bricks: "end_stone_bricks",
  melon_block: "melon",
  lit_pumpkin: "jack_o_lantern",
  noteblock: "note_block",
  golden_rail: "powered_rail",
  mob_spawner: "spawner",
  monster_egg: "infested_stone",
  slime: "slime_block",
  magma: "magma_block",
  snow_layer: "snow",
  ice: "ice",
  portal: "nether_portal",
  end_portal: "end_portal",
  end_gateway: "end_gateway",
  structure_block: "structure_block",
  command_block: "command_block",
  beacon: "beacon",
  bed: "white_bed",
  skull: "player_head",
  standing_banner: "white_banner",
  wall_banner: "white_wall_banner",
  standing_sign: "oak_sign",
  wall_sign: "oak_wall_sign",
  sign: "oak_sign",
  wooden_door: "oak_door",
  trapdoor: "oak_trapdoor",
  fence: "oak_fence",
  fence_gate: "oak_fence_gate",
  wooden_pressure_plate: "oak_pressure_plate",
  wooden_button: "oak_button",
  wooden_slab: "oak_slab",
  double_wooden_slab: "oak_slab",
  stone_slab: "smooth_stone_slab",
  double_stone_slab: "smooth_stone_slab",
  double_stone_slab2: "red_sandstone_slab",
  stone_slab2: "red_sandstone_slab",
  double_purpur_slab: "purpur_slab",
  purpur_double_slab: "purpur_slab",
  quartz_ore: "nether_quartz_ore",
  grass_path: "dirt_path",
  lit_furnace: "furnace",
  unlit_redstone_torch: "redstone_torch",
  lit_redstone_ore: "redstone_ore",
  lit_redstone_lamp: "redstone_lamp",
  unpowered_repeater: "repeater",
  powered_repeater: "repeater",
  unpowered_comparator: "comparator",
  powered_comparator: "comparator",
  daylight_detector_inverted: "daylight_detector",
  piston_extension: "piston_head",
  "block of gold": "gold_block",
  "block of iron": "iron_block",
  "gold ore": "gold_ore",
  "iron ore": "iron_ore",
  "coal ore": "coal_ore",
  "double slab": "smooth_stone_slab",
  slab: "smooth_stone_slab",
  stained_glass: "glass",
  stained_glass_pane: "glass_pane",
  carpet: "white_carpet",
  concrete: "white_concrete",
  concrete_powder: "white_concrete_powder",
  hardened_clay: "terracotta",
  stained_hardened_clay: "white_terracotta",
  wool: "white_wool",
  cloth: "white_wool",
  "red cloth": "red_wool",
  "orange cloth": "orange_wool",
  "yellow cloth": "yellow_wool",
  "lime cloth": "lime_wool",
  "green cloth": "green_wool",
  "aqua green cloth": "light_blue_wool",
  "cyan cloth": "cyan_wool",
  "blue cloth": "blue_wool",
  "purple cloth": "purple_wool",
  "indigo cloth": "blue_wool",
  "violet cloth": "magenta_wool",
  "magenta cloth": "magenta_wool",
  "pink cloth": "pink_wool",
  "black cloth": "black_wool",
  "gray cloth": "gray_wool",
  "white cloth": "white_wool",
  web: "cobweb",
  unpowered_redstone_repeater: "repeater",
};

const COLOR_OVERRIDES: Record<string, string> = {
  air: "000000",
  cave_air: "000000",
  void_air: "000000",
  water: "3f76e4",
  bubble_column: "3f76e4",
  lava: "ea7212",
  ice: "79a8ff",
  packed_ice: "8db6f2",
  blue_ice: "74a3f5",
  grass_block: "6a9c3f",
  grass: "6a9c3f",
  short_grass: "6a9c3f",
  tall_grass: "6a9c3f",
  fern: "5b8c39",
  large_fern: "5b8c39",
  vine: "4d7f2b",
  lily_pad: "3d7a2b",
  sugar_cane: "79a54b",
  bamboo: "7ba63f",
  oak_leaves: "4a7a2a",
  spruce_leaves: "3f6b3a",
  birch_leaves: "6f9a45",
  jungle_leaves: "3b7a1e",
  acacia_leaves: "6c8f31",
  dark_oak_leaves: "35591f",
  mangrove_leaves: "4a7a2f",
  cherry_leaves: "d98ea8",
  azalea_leaves: "5d7f36",
  flowering_azalea_leaves: "6f8f47",
  pale_oak_leaves: "8c9a7a",
  redstone_wire: "b02020",
  nether_portal: "7a2bcc",
  end_portal: "0a0a12",
};

function canonicalBlockName(raw: string): string {
  const lower = raw.trim().toLowerCase().replace(/\s+/g, "_");
  const key = raw.trim().toLowerCase();
  return BLOCK_NAME_ALIASES[key] ?? BLOCK_NAME_ALIASES[lower] ?? lower;
}

function normalizeColorName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/^minecraft:/, "")
    .replace(/\s+/g, "_");
}

const BLOCK_COLOR_ALIASES: Record<string, string> = {
  short_grass: "grass_block",
  tall_grass: "grass_block",
  fern: "grass_block",
  large_fern: "grass_block",
  grass: "grass_block",
  vine: "oak_leaves",
  sugar_cane: "grass_block",
  bamboo: "grass_block",
  lily_pad: "oak_leaves",
  moss_block: "moss_block",
  moss_carpet: "moss_block",
  wheat: "grass_block",
  carrots: "grass_block",
  potatoes: "grass_block",
  beetroots: "grass_block",
  sweet_berry_bush: "oak_leaves",
  glow_berries: "oak_leaves",
  cave_vines: "oak_leaves",
  twisting_vines: "oak_leaves",
  weeping_vines: "oak_leaves",
  hanging_roots: "oak_leaves",
  pale_hanging_moss: "pale_oak_leaves",
  dripleaf: "oak_leaves",
  big_dripleaf: "oak_leaves",
  small_dripleaf: "oak_leaves",
  spore_blossom: "cherry_leaves",
  azalea: "oak_leaves",
  flowering_azalea: "cherry_leaves",
  water: "water",
  bubble_column: "water",
  lava: "lava",
  fire: "lava",
  soul_fire: "lava",
  nether_portal: "nether_portal",
  end_portal: "end_portal",
};

function resolveTexturePath(texture: string): string | null {
  let value = texture.trim().replace(/^minecraft:/, "");
  if (!value || value === "missingno") return null;
  if (value.startsWith("blocks/")) value = value.slice("blocks/".length);
  else if (value.includes(":")) return null;
  const file = resolve(assetsRoot, "blocks", `${value}.png`);
  return existsSync(file) ? file : null;
}

function averageTextureColor(file: string): number | null {
  try {
    const png = PNG.sync.read(readFileSync(file));
    const width = Math.min(16, png.width);
    const height = Math.min(16, png.height);
    let r = 0;
    let g = 0;
    let b = 0;
    let count = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = (y * png.width + x) * 4;
        const alpha = png.data[index + 3] ?? 0;
        if (alpha < 32) continue;
        r += png.data[index] ?? 0;
        g += png.data[index + 1] ?? 0;
        b += png.data[index + 2] ?? 0;
        count += 1;
      }
    }
    if (count === 0) return null;
    return (
      ((Math.round(r / count) << 16) | (Math.round(g / count) << 8) | Math.round(b / count)) >>> 0
    );
  } catch {
    return null;
  }
}

function hashFallbackColor(name: string): number {
  let hash = 2166136261;
  for (let i = 0; i < name.length; i += 1) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hue = (hash >>> 0) % 360;
  const saturation = 0.28 + ((hash >>> 9) % 20) / 100;
  const lightness = 0.38 + ((hash >>> 15) % 18) / 100;
  const c = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lightness - c / 2;
  let rgb: [number, number, number];
  if (hue < 60) rgb = [c, x, 0];
  else if (hue < 120) rgb = [x, c, 0];
  else if (hue < 180) rgb = [0, c, x];
  else if (hue < 240) rgb = [0, x, c];
  else if (hue < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  const [r, g, b] = rgb;
  return (
    ((Math.round((r + m) * 255) << 16) |
      (Math.round((g + m) * 255) << 8) |
      Math.round((b + m) * 255)) >>>
    0
  );
}

function loadModernTextureMap(): Map<string, string> {
  const entries = JSON.parse(
    readFileSync(resolve(assetsRoot, "blocks_textures.json"), "utf8"),
  ) as Array<{ name?: string; blockState?: string; texture?: string }>;
  const map = new Map<string, string>();
  for (const entry of entries) {
    const name = entry.name ? normalizeColorName(entry.name) : "";
    if (!name || map.has(name)) continue;
    const path = entry.texture ? resolveTexturePath(entry.texture) : null;
    if (path) map.set(name, path);
  }
  return map;
}

const modernTextureMap = loadModernTextureMap();
const colorCache = new Map<string, number>();

function colorForBlockName(rawName: string): number {
  const name = normalizeColorName(rawName);
  const cached = colorCache.get(name);
  if (cached !== undefined) return cached;

  const override = COLOR_OVERRIDES[name];
  if (override) {
    const value = Number.parseInt(override, 16);
    colorCache.set(name, value);
    return value;
  }

  const leaf = /^(.*)_leaves$/.exec(name);
  if (leaf) {
    const prefix = leaf[1] ?? "";
    const leafOverride = COLOR_OVERRIDES[`${prefix}_leaves`];
    if (leafOverride) {
      const value = Number.parseInt(leafOverride, 16);
      colorCache.set(name, value);
      return value;
    }
  }

  const alias = BLOCK_COLOR_ALIASES[name] ?? name;
  const direct = COLOR_OVERRIDES[alias];
  if (direct) {
    const value = Number.parseInt(direct, 16);
    colorCache.set(name, value);
    return value;
  }

  const specialTop =
    alias === "grass_block"
      ? resolve(assetsRoot, "blocks", "grass_block_top.png")
      : alias === "grass"
        ? resolve(assetsRoot, "blocks", "grass_block_top.png")
        : null;
  const file = specialTop && existsSync(specialTop) ? specialTop : modernTextureMap.get(alias);
  let color = file ? averageTextureColor(file) : null;
  if (color === null) color = hashFallbackColor(name);
  colorCache.set(name, color);
  return color;
}

function encodeVarInt(value: number, out: number[]): void {
  let remaining = value >>> 0;
  while (remaining >= 0x80) {
    out.push((remaining & 0x7f) | 0x80);
    remaining >>>= 7;
  }
  out.push(remaining);
}

interface BlockRange {
  min: number;
  max: number;
  name: string;
}

interface VersionData {
  blocks?: Record<string, unknown>;
  blocksArray?: Array<{ name: string; minStateId?: number; maxStateId?: number; id?: number }>;
}

function blocksForVersion(version: string): VersionData["blocksArray"] {
  let data = minecraftData(version) as VersionData | null;
  if (!data?.blocksArray?.length) {
    // Vendored future labels (26.2+) reuse the latest available 26.1 block data.
    if (version.startsWith("26.")) data = minecraftData("26.1") as VersionData | null;
    else if (version.startsWith("1.21.")) data = minecraftData("1.21.4") as VersionData | null;
  }
  return data?.blocksArray;
}

const allNames = new Set<string>();
const versionBlocks = new Map<string, BlockRange[]>();

for (const version of SUPPORTED_VERSIONS) {
  if (version === "0.30c") continue;
  const blocks = blocksForVersion(version);
  if (!blocks || blocks.length === 0) continue;
  const ranges: BlockRange[] = [];
  for (const block of blocks) {
    if (!block?.name) continue;
    const min = Math.max(0, Math.trunc(block.minStateId ?? block.id ?? 0));
    const max = Math.max(min, Math.trunc(block.maxStateId ?? block.id ?? min));
    const name = canonicalBlockName(block.name);
    allNames.add(name);
    ranges.push({ min, max, name });
  }
  ranges.sort((a, b) => a.min - b.min || a.max - b.max);
  versionBlocks.set(version, ranges);
}

const blockNames = [...allNames].sort();
const nameIndex = new Map(blockNames.map((name, index) => [name, index]));
const blockColors = blockNames.map((name) => {
  const canonical = canonicalBlockName(name);
  return colorForBlockName(canonical);
});

const familyBySignature = new Map<string, { key: string; encoded: string }>();
const versionFamilies: Record<string, string> = {};
const familyTables: Record<string, string> = {};
let familyCounter = 0;

for (const [version, ranges] of versionBlocks) {
  const maxState = ranges.reduce((high, range) => Math.max(high, range.max), 0);
  const signature = createHash("md5")
    .update(ranges.map((range) => `${range.min}-${range.max}:${range.name}`).join(","))
    .digest("hex");
  let family = familyBySignature.get(signature);
  if (!family) {
    const bytes: number[] = [];
    encodeVarInt(maxState + 1, bytes);
    encodeVarInt(ranges.length, bytes);
    let previousEnd = -1;
    for (const range of ranges) {
      encodeVarInt(Math.max(0, range.min - previousEnd - 1), bytes);
      encodeVarInt(range.max - range.min + 1, bytes);
      encodeVarInt(nameIndex.get(range.name) ?? 0, bytes);
      previousEnd = range.max;
    }
    const key = `f${familyCounter}`;
    familyCounter += 1;
    const encoded = Buffer.from(bytes).toString("base64");
    family = { key, encoded };
    familyBySignature.set(signature, family);
    familyTables[key] = encoded;
  }
  versionFamilies[version] = family.key;
}

const output = `// @ts-nocheck
// Generated by scripts/generate-block-palette.ts. Do not edit by hand.
// Block state tables cover every bundled protocol version; colors are averaged
// from the vanilla 1.21.4 block textures with tinted block overrides.

export const BLOCK_NAMES: readonly string[] = ${JSON.stringify(blockNames)};

export const BLOCK_COLORS: readonly number[] = ${JSON.stringify(blockColors)};

export const VERSION_FAMILIES: Readonly<Record<string, string>> = ${JSON.stringify(versionFamilies)};

export const BLOCK_FAMILY_TABLES: Readonly<Record<string, string>> = ${JSON.stringify(familyTables)};
`;

writeFileSync(target, output, "utf8");
console.log(
  `[block-palette] wrote ${blockNames.length} block names, ${Object.keys(versionFamilies).length} versions, ${Object.keys(familyTables).length} families (${Math.round(output.length / 1024)} KB)`,
);
