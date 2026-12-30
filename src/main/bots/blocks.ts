import { Vec3 } from "vec3";
import { matchesTextQuery, toFiniteNumber, toPoint } from "./botState";
import { BotError } from "./errors";
import type {
  BlockFace,
  BotBlockAtResult,
  BotBlockSnapshot,
  FindBlocksQuery,
  MineflayerBot,
  Point3,
} from "./types";

export interface RawBlockAt {
  loaded: boolean;
  block: Record<string, any> | null;
}

export interface ResolvedBlock {
  block: Record<string, any>;
  snapshot: BotBlockSnapshot;
}

export interface PlaceBlockTarget {
  target: Point3;
  supportPosition: Point3;
  clickedFace: BlockFace;
  supportBlock: Record<string, any>;
  support: BotBlockSnapshot;
}

const FACE_VECTORS: Record<BlockFace, Point3> = {
  top: { x: 0, y: 1, z: 0 },
  bottom: { x: 0, y: -1, z: 0 },
  north: { x: 0, y: 0, z: -1 },
  south: { x: 0, y: 0, z: 1 },
  west: { x: -1, y: 0, z: 0 },
  east: { x: 1, y: 0, z: 0 },
};

const OPPOSITE_FACE: Record<BlockFace, BlockFace> = {
  top: "bottom",
  bottom: "top",
  north: "south",
  south: "north",
  west: "east",
  east: "west",
};

/** Minecraft protocol face/direction index for a named block face. */
const PROTOCOL_FACE: Record<BlockFace, number> = {
  bottom: 0,
  top: 1,
  north: 2,
  south: 3,
  west: 4,
  east: 5,
};

const EMPTY_BLOCK_NAMES = new Set(["air", "cave_air", "void_air"]);
const LIQUID_BLOCK_NAMES = new Set([
  "water",
  "flowing_water",
  "lava",
  "flowing_lava",
  "bubble_column",
]);

function blockName(block: Record<string, any>): string {
  return typeof block.name === "string" ? block.name.replace(/^minecraft:/, "") : "unknown";
}

function isEmptyBlock(block: Record<string, any>): boolean {
  return EMPTY_BLOCK_NAMES.has(blockName(block));
}

export function faceVector(face: BlockFace): Point3 {
  return FACE_VECTORS[face];
}

export function oppositeFace(face: BlockFace): BlockFace {
  return OPPOSITE_FACE[face];
}

export function blockFaceToProtocol(face: BlockFace): number {
  return PROTOCOL_FACE[face];
}

export function blockPositionKey(position: Point3): string {
  return `${Math.trunc(position.x)},${Math.trunc(position.y)},${Math.trunc(position.z)}`;
}

function roundedPoint(point: Point3): Point3 {
  return {
    x: Math.round(point.x * 1000) / 1000,
    y: Math.round(point.y * 1000) / 1000,
    z: Math.round(point.z * 1000) / 1000,
  };
}

function isColumnLoaded(bot: Record<string, any>, x: number, z: number): boolean | null {
  const world = bot.world;
  if (!world || typeof world.getColumn !== "function") return null;
  try {
    const column = world.getColumn(Math.floor(x / 16), Math.floor(z / 16));
    return column !== null && column !== undefined;
  } catch {
    return null;
  }
}

/** Read a raw prismarine block, distinguishing an unloaded chunk from air. */
export function rawBlockAt(bot: MineflayerBot, position: Point3): RawBlockAt {
  const { x, y, z } = position;
  const loaded = isColumnLoaded(bot, x, z);
  if (loaded === false) return { loaded: false, block: null };
  try {
    const vec = new Vec3(Math.trunc(x), Math.trunc(y), Math.trunc(z));
    const block =
      typeof bot.blockAt === "function"
        ? bot.blockAt(vec, false)
        : bot.world && typeof bot.world.getBlock === "function"
          ? bot.world.getBlock(vec)
          : null;
    if (!block || typeof block !== "object") return { loaded: false, block: null };
    return { loaded: true, block: block as Record<string, any> };
  } catch {
    return { loaded: false, block: null };
  }
}

export function serializeBlock(
  block: Record<string, any>,
  origin: Point3 | null = null,
): BotBlockSnapshot {
  const name = blockName(block);
  const rawPosition = block.position as Record<string, unknown> | undefined;
  const position: Point3 = {
    x: Math.trunc(toFiniteNumber(rawPosition?.x, 0)),
    y: Math.trunc(toFiniteNumber(rawPosition?.y, 0)),
    z: Math.trunc(toFiniteNumber(rawPosition?.z, 0)),
  };
  let rawProperties: unknown = block._properties;
  if (typeof block.getProperties === "function") {
    try {
      rawProperties = block.getProperties();
    } catch {
      rawProperties = block._properties;
    }
  }
  const properties: Record<string, string> = {};
  if (rawProperties && typeof rawProperties === "object") {
    for (const [key, value] of Object.entries(rawProperties as Record<string, unknown>)) {
      if (value !== undefined && value !== null) properties[key] = String(value);
    }
  }
  const center: Point3 = { x: position.x + 0.5, y: position.y + 0.5, z: position.z + 0.5 };
  const distance = origin
    ? Math.round(Math.hypot(center.x - origin.x, center.y - origin.y, center.z - origin.z) * 100) /
      100
    : null;
  const hardness =
    typeof block.hardness === "number" && Number.isFinite(block.hardness) ? block.hardness : null;
  return {
    name,
    displayName: typeof block.displayName === "string" ? block.displayName : name,
    type: Math.trunc(toFiniteNumber(block.type, 0)),
    stateId: Math.trunc(toFiniteNumber(block.stateId, 0)),
    hardness,
    diggable: block.diggable === true,
    solid: block.solid === true || block.boundingBox === "block",
    transparent: block.transparent === true,
    liquid: block.liquid === true || LIQUID_BLOCK_NAMES.has(name),
    boundingBox: typeof block.boundingBox === "string" ? block.boundingBox : null,
    properties,
    position,
    distance,
  };
}

export function collectBlockAt(bot: MineflayerBot, position: Point3): BotBlockAtResult {
  const raw = rawBlockAt(bot, position);
  if (!raw.loaded || !raw.block) return { loaded: raw.loaded, block: null };
  return {
    loaded: true,
    block: serializeBlock(raw.block, toPoint(bot.entity?.position)),
  };
}

export function blockFingerprint(result: BotBlockAtResult): string {
  if (!result.loaded || !result.block) {
    return JSON.stringify({ loaded: result.loaded, block: null });
  }
  const block = result.block;
  return JSON.stringify({
    loaded: true,
    name: block.name,
    stateId: block.stateId,
    properties: block.properties,
  });
}

function positionLabel(position: Point3): string {
  return `${Math.trunc(position.x)}, ${Math.trunc(position.y)}, ${Math.trunc(position.z)}`;
}

export function resolveBlockForAction(
  bot: MineflayerBot,
  position: Point3,
  options: { requireDiggable?: boolean } = {},
): ResolvedBlock {
  const raw = rawBlockAt(bot, position);
  if (!raw.loaded) {
    throw new BotError(
      "block_not_loaded",
      "Block is not loaded",
      `The chunk containing ${positionLabel(position)} is not loaded.`,
      "Move closer or wait for chunks to load, then check get_block.",
    );
  }
  if (!raw.block || isEmptyBlock(raw.block)) {
    throw new BotError(
      "block_not_found",
      "No block at position",
      `There is no block at ${positionLabel(position)}.`,
      "Check get_block or find_blocks for the current world state.",
    );
  }
  const snapshot = serializeBlock(raw.block, toPoint(bot.entity?.position));
  if (options.requireDiggable) {
    const hardness = snapshot.hardness;
    if (!snapshot.diggable || (hardness !== null && hardness < 0)) {
      throw new BotError(
        "block_not_diggable",
        "Block cannot be broken",
        `${snapshot.displayName} at ${positionLabel(position)} cannot be dug.`,
        "Choose a diggable block; unbreakable blocks reject block_dig.",
      );
    }
  }
  return { block: raw.block, snapshot };
}

export function resolvePlaceTarget(
  bot: MineflayerBot,
  targetInput: Point3,
  against: BlockFace,
): PlaceBlockTarget {
  const target: Point3 = {
    x: Math.trunc(targetInput.x),
    y: Math.trunc(targetInput.y),
    z: Math.trunc(targetInput.z),
  };
  const offset = faceVector(against);
  const supportPosition: Point3 = {
    x: target.x + offset.x,
    y: target.y + offset.y,
    z: target.z + offset.z,
  };
  const destination = rawBlockAt(bot, target);
  if (
    destination.loaded &&
    destination.block &&
    !isEmptyBlock(destination.block) &&
    destination.block.boundingBox === "block"
  ) {
    const occupied = serializeBlock(destination.block, toPoint(bot.entity?.position));
    throw new BotError(
      "block_occupied",
      "Destination is occupied",
      `${occupied.displayName} already occupies ${positionLabel(target)}.`,
      "Choose an empty or replaceable position, or inspect it with get_block.",
    );
  }
  const support = resolveBlockForAction(bot, supportPosition);
  return {
    target,
    supportPosition,
    clickedFace: oppositeFace(against),
    supportBlock: support.block,
    support: support.snapshot,
  };
}

export function collectBlockMatches(
  bot: MineflayerBot,
  query: FindBlocksQuery,
): { blocks: BotBlockSnapshot[]; count: number; origin: Point3 | null } {
  const origin = toPoint(bot.entity?.position);
  if (!origin) return { blocks: [], count: 0, origin: null };
  if (typeof bot.findBlocks !== "function") {
    throw new BotError(
      "block_search_unavailable",
      "Block search is unavailable",
      "This session cannot search the packet-derived world.",
    );
  }
  const matching = (block: Record<string, any> | null): boolean => {
    if (!block) return false;
    if (!query.name) return !isEmptyBlock(block);
    const name = blockName(block);
    const displayName = typeof block.displayName === "string" ? block.displayName : name;
    return matchesTextQuery(`${name}\n${displayName}`, query.name);
  };
  const positions = bot.findBlocks({
    matching,
    point: new Vec3(origin.x, origin.y, origin.z),
    maxDistance: query.maxDistance,
    count: query.limit,
  });
  const blocks: BotBlockSnapshot[] = [];
  if (Array.isArray(positions)) {
    for (const position of positions) {
      const point = toPoint(position);
      if (!point) continue;
      const at = collectBlockAt(bot, point);
      if (at.block) blocks.push(at.block);
    }
  }
  return { blocks, count: blocks.length, origin: roundedPoint(origin) };
}
