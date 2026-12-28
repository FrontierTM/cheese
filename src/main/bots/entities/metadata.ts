import createPrismarineBlock from "prismarine-block";
import createPrismarineChat from "prismarine-chat";
import createPrismarineItem from "prismarine-item";
import nbt from "prismarine-nbt";
import { Vec3 } from "vec3";
import { BOT_RENDERER_VERSION } from "../constants";
import type { MineflayerBot, NametagMode } from "../types";

export type EntityCategory =
  | "player"
  | "living"
  | "display"
  | "falling_block"
  | "physics"
  | "vehicle"
  | "decoration"
  | "marker"
  | "other";

export interface EntityNameTag {
  text: string;
  motd: string;
  source: "player" | "custom" | "fallback";
}

export interface EntityItemStack {
  name: string;
  count: number;
}

export interface EntityBlockState {
  name: string;
  stateId: number;
  properties: Record<string, string>;
}

export interface EntityTransform {
  translation: Vec3;
  scale: Vec3;
  leftRotation: { x: number; y: number; z: number; w: number };
  rightRotation: { x: number; y: number; z: number; w: number };
}

export interface EntityDisplayData extends EntityTransform {
  billboard: number;
  brightnessOverride: number | null;
  viewRange: number;
  width: number;
  height: number;
  shadowRadius: number;
  shadowStrength: number;
}

export interface EntityTextDisplayData {
  text: string;
  motd: string;
  lineWidth: number;
  backgroundArgb: number;
  opacity: number;
  shadow: boolean;
  seeThrough: boolean;
  defaultBackground: boolean;
  alignment: "center" | "left" | "right";
}

const FALLBACK_INDEX: Record<string, number> = {
  shared_flags: 0,
  custom_name: 2,
  custom_name_visible: 3,
  translation: 11,
  scale: 12,
  left_rotation: 13,
  right_rotation: 14,
  billboard_render_constraints: 15,
  brightness_override: 16,
  view_range: 17,
  shadow_radius: 18,
  shadow_strength: 19,
  width: 20,
  height: 21,
  glow_color_override: 22,
  block_state: 23,
  item_stack: 23,
  text: 23,
  line_width: 24,
  background_color: 25,
  text_opacity: 26,
  style_flags: 27,
  fuse: 8,
  item: 8,
  item_display: 24,
  flags: 8,
  in_ground: 10,
  radius: 8,
  beam_target: 8,
  show_bottom: 9,
  rotation: 9,
  painting_variant: 8,
};

/** Entity types that Minecraft renders as display entities. */
export const DISPLAY_ENTITY_NAMES = new Set(["block_display", "item_display", "text_display"]);

/** Entity types rendered with velocity/gravity/fuse-driven poses. */
export const PHYSICS_ENTITY_NAMES = new Set([
  "falling_block",
  "tnt",
  "item",
  "experience_orb",
  "arrow",
  "spectral_arrow",
  "trident",
  "snowball",
  "egg",
  "ender_pearl",
  "experience_bottle",
  "potion",
  "eye_of_ender",
  "firework_rocket",
  "fireball",
  "small_fireball",
  "dragon_fireball",
  "wither_skull",
  "shulker_bullet",
  "llama_spit",
  "fishing_bobber",
  "wind_charge",
  "breeze_wind_charge",
  "evoker_fangs",
  "end_crystal",
  "lightning_bolt",
  "area_effect_cloud",
  "ominous_item_spawner",
]);

const DECORATION_ENTITY_NAMES = new Set([
  "item_frame",
  "glow_item_frame",
  "painting",
  "leash_knot",
]);

const MARKER_ENTITY_NAMES = new Set(["marker", "interaction"]);

const chatClasses = new Map<string, ReturnType<typeof createPrismarineChat>>();
const blockClasses = new WeakMap<object, ReturnType<typeof createPrismarineBlock>>();
const itemClasses = new WeakMap<object, ReturnType<typeof createPrismarineItem>>();

function chatClassFor(bot: MineflayerBot | null): ReturnType<typeof createPrismarineChat> {
  const key =
    (typeof bot?.registry?.version?.minecraftVersion === "string" &&
      bot.registry.version.minecraftVersion) ||
    (typeof bot?.version === "string" ? bot.version : BOT_RENDERER_VERSION);
  const cached = chatClasses.get(key);
  if (cached) return cached;
  let ChatMessage: ReturnType<typeof createPrismarineChat>;
  try {
    ChatMessage = createPrismarineChat(bot?.registry ?? key);
  } catch {
    ChatMessage = createPrismarineChat(key);
  }
  chatClasses.set(key, ChatMessage);
  return ChatMessage;
}

function blockClassFor(bot: MineflayerBot): ReturnType<typeof createPrismarineBlock> | null {
  const registry = bot.registry;
  if (!registry || typeof registry !== "object") return null;
  let Block = blockClasses.get(registry);
  if (!Block) {
    Block = createPrismarineBlock(registry);
    blockClasses.set(registry, Block);
  }
  return Block;
}

function itemClassFor(bot: MineflayerBot): ReturnType<typeof createPrismarineItem> | null {
  const registry = bot.registry;
  if (!registry || typeof registry !== "object") return null;
  let Item = itemClasses.get(registry);
  if (!Item) {
    Item = createPrismarineItem(registry);
    itemClasses.set(registry, Item);
  }
  return Item;
}

export function metadataValue(
  bot: MineflayerBot,
  entity: Record<string, any>,
  name: string,
  fallbackIndex?: number,
): unknown {
  const metadata = entity?.metadata;
  if (!metadata || typeof metadata !== "object") return undefined;
  if (Array.isArray(metadata)) {
    const named = metadata.find((entry: any) => entry && entry.key === name);
    if (named) return named.value;
    const index = resolveMetadataIndex(bot, entity, name, fallbackIndex);
    const found = metadata.find((entry: any) => entry && entry.key === index);
    if (found) return found.value;
    return metadata[index];
  }
  if (name in metadata) return metadata[name];
  const index = resolveMetadataIndex(bot, entity, name, fallbackIndex);
  if (index >= 0) return metadata[index];
  return undefined;
}

function resolveMetadataIndex(
  bot: MineflayerBot,
  entity: Record<string, any>,
  name: string,
  fallbackIndex?: number,
): number {
  const entityName = typeof entity.name === "string" ? entity.name.toLowerCase() : "";
  const definition =
    bot.registry?.entitiesByName?.[entityName] ?? bot.registry?.entitiesByName?.[entity.name];
  const keys = definition?.metadataKeys;
  if (Array.isArray(keys)) {
    const index = keys.indexOf(name);
    if (index >= 0) return index;
  }
  return fallbackIndex ?? FALLBACK_INDEX[name] ?? -1;
}

function unwrapOptionalComponent(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  if (typeof record.present === "boolean") return record.present ? record.value : null;
  return value;
}

/** Convert a JSON/NBT chat component (or ChatMessage) into plain text and MOTD. */
export function componentToText(
  bot: MineflayerBot | null,
  value: unknown,
): { text: string; motd: string } | null {
  const input = unwrapOptionalComponent(value);
  if (input === null || input === undefined) return null;
  if (typeof input === "string") {
    if (!input) return null;
    try {
      const ChatMessage = chatClassFor(bot);
      const message = ChatMessage.fromNotch(input);
      const text = message.toString();
      const motd = message.toMotd();
      return text || motd ? { text, motd: motd || text } : null;
    } catch {
      return { text: input, motd: input };
    }
  }
  if (typeof input !== "object") {
    const text = String(input);
    return text ? { text, motd: text } : null;
  }
  const maybeMessage = input as { toString?: () => string; toMotd?: () => string };
  if (typeof maybeMessage.toMotd === "function" && typeof maybeMessage.toString === "function") {
    try {
      const text = maybeMessage.toString();
      const motd = maybeMessage.toMotd();
      if (text || motd) return { text, motd: motd || text };
    } catch {
      // Fall through to prismarine-chat parsing.
    }
  }
  try {
    const ChatMessage = chatClassFor(bot);
    // fromNotch accepts decoded anonymous NBT components at runtime.
    const message = ChatMessage.fromNotch(input as any);
    const text = message.toString();
    const motd = message.toMotd();
    if (text || motd) return { text, motd: motd || text };
  } catch {
    // Fall through to the raw component fields.
  }
  const record = input as Record<string, unknown>;
  const nbtValue =
    record.value && typeof record.value === "object"
      ? (record.value as Record<string, unknown>)
      : undefined;
  const text =
    typeof nbtValue?.text === "string"
      ? nbtValue.text
      : typeof record.text === "string"
        ? record.text
        : typeof record.displayName === "string"
          ? record.displayName
          : typeof record.value === "string"
            ? record.value
            : "";
  return text ? { text, motd: text } : null;
}

function readCustomName(
  bot: MineflayerBot,
  entity: Record<string, any>,
): { text: string; motd: string } | null {
  return componentToText(bot, metadataValue(bot, entity, "custom_name", 2));
}

export function readNametag(
  bot: MineflayerBot,
  entity: Record<string, any>,
  mode: NametagMode = "vanilla",
): EntityNameTag | null {
  if (mode === "off") return null;
  const sharedFlags = Number(metadataValue(bot, entity, "shared_flags", 0) ?? 0);
  const custom = readCustomName(bot, entity);
  const customVisible = Boolean(metadataValue(bot, entity, "custom_name_visible", 3));

  if (entity.name === "player" || entity.type === "player") {
    const username =
      typeof entity.username === "string" && entity.username
        ? entity.username
        : typeof entity.name === "string" && entity.name !== "player"
          ? entity.name
          : null;
    if (!username) return null;
    if (mode === "vanilla" && (sharedFlags & 0x02) !== 0) return null;
    const playerInfo = bot.players?.[username] as Record<string, unknown> | undefined;
    const display = componentToText(bot, playerInfo?.displayName);
    if (display) return { ...display, source: "player" };
    return { text: username, motd: username, source: "player" };
  }

  if (custom && (customVisible || mode === "all")) {
    return { ...custom, source: "custom" };
  }
  if (mode !== "all") return null;
  const fallback =
    (typeof entity.displayName === "string" && entity.displayName) ||
    humanizeEntityName(typeof entity.name === "string" ? entity.name : "");
  if (!fallback) return null;
  return { text: fallback, motd: fallback, source: "fallback" };
}

export function humanizeEntityName(name: string): string {
  return name
    .replace(/^minecraft:/, "")
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function isEntityInvisible(bot: MineflayerBot, entity: Record<string, any>): boolean {
  const flags = Number(metadataValue(bot, entity, "shared_flags", 0) ?? 0);
  return (flags & 0x20) !== 0;
}

/** Resolve a slot/item-stack metadata value across protocol versions. */
export function readItemStack(bot: MineflayerBot, value: unknown): EntityItemStack | null {
  if (!value || typeof value !== "object") return null;
  const slot = value as Record<string, unknown>;
  if (slot.present === false) return null;
  const rawId = slot.itemId ?? slot.itemID ?? slot.id ?? slot.type;
  const count = Number(slot.itemCount ?? slot.count ?? 1);
  if (!Number.isFinite(count) || count <= 0) return null;
  const stackCount = Math.max(1, Math.trunc(count));
  if (typeof rawId === "string" && rawId) {
    return { name: rawId.replace(/^minecraft:/, ""), count: stackCount };
  }
  if (typeof rawId !== "number" || rawId <= 0) return null;
  try {
    const Item = itemClassFor(bot);
    const parsed = Item?.fromNotch({ ...slot, itemId: rawId, itemCount: count } as any);
    if (parsed?.name && parsed.name !== "unknown") {
      return { name: parsed.name.replace(/^minecraft:/, ""), count: stackCount };
    }
  } catch {
    // Invalid slots or unsupported versions simply have no renderable item.
  }
  return null;
}

function blockStateCompound(value: unknown): Record<string, any> | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, any>;
  if (typeof record.type === "string" && record.value && typeof record.value === "object") {
    try {
      const simplified = nbt.simplify(record as any) as Record<string, any> | undefined;
      if (simplified && typeof simplified === "object") return simplified;
    } catch {
      // Fall back to the unsimplified shape.
    }
  }
  return record.value && typeof record.value === "object" ? record.value : record;
}

/** Resolve block-state metadata (global state ID or NBT compound) into a block name/properties. */
export function readBlockState(bot: MineflayerBot, value: unknown): EntityBlockState | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") {
    const compound = blockStateCompound(value);
    const rawName = compound?.Name ?? compound?.name;
    if (typeof rawName === "string" && rawName) {
      const properties: Record<string, string> = {};
      const rawProps = compound?.Properties ?? compound?.properties;
      if (rawProps && typeof rawProps === "object") {
        for (const [key, prop] of Object.entries(rawProps as Record<string, unknown>)) {
          const propValue =
            prop && typeof prop === "object" && "value" in (prop as Record<string, unknown>)
              ? (prop as Record<string, unknown>).value
              : prop;
          if (propValue !== undefined && propValue !== null) {
            properties[key] = String(propValue);
          }
        }
      }
      const name = rawName.replace(/^minecraft:/, "");
      const block = bot.registry?.blocksByName?.[name];
      const stateId = Number(block?.defaultState ?? 0);
      return { name, stateId, properties };
    }
  }
  const stateId = Number(value);
  if (!Number.isInteger(stateId) || stateId < 0) return null;
  const block = bot.registry?.blocksByStateId?.[stateId] as Record<string, any> | undefined;
  if (!block || typeof block.name !== "string") return null;
  let properties: Record<string, string> = {};
  try {
    const Block = blockClassFor(bot);
    if (Block) {
      const parsed = Block.fromStateId(stateId, 0);
      properties = Object.fromEntries(
        Object.entries(parsed.getProperties()).map(([key, prop]) => [key, String(prop)]),
      );
    }
  } catch {
    properties = {};
  }
  return {
    name: block.name,
    stateId,
    properties,
  };
}

function vector3(value: unknown, fallback: Vec3): Vec3 {
  if (Array.isArray(value)) {
    return new Vec3(
      Number(value[0] ?? fallback.x),
      Number(value[1] ?? fallback.y),
      Number(value[2] ?? fallback.z),
    );
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return new Vec3(
      Number(record.x ?? fallback.x),
      Number(record.y ?? fallback.y),
      Number(record.z ?? fallback.z),
    );
  }
  return fallback.clone();
}

function quaternion(
  value: unknown,
  fallback: { x: number; y: number; z: number; w: number },
): { x: number; y: number; z: number; w: number } {
  if (Array.isArray(value)) {
    return {
      x: Number(value[0] ?? fallback.x),
      y: Number(value[1] ?? fallback.y),
      z: Number(value[2] ?? fallback.z),
      w: Number(value[3] ?? fallback.w),
    };
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return {
      x: Number(record.x ?? fallback.x),
      y: Number(record.y ?? fallback.y),
      z: Number(record.z ?? fallback.z),
      w: Number(record.w ?? fallback.w),
    };
  }
  return { ...fallback };
}

function finiteNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readEntityTransform(bot: MineflayerBot, entity: Record<string, any>): EntityTransform {
  return {
    translation: vector3(metadataValue(bot, entity, "translation", 11), new Vec3(0, 0, 0)),
    scale: vector3(metadataValue(bot, entity, "scale", 12), new Vec3(1, 1, 1)),
    leftRotation: quaternion(metadataValue(bot, entity, "left_rotation", 13), {
      x: 0,
      y: 0,
      z: 0,
      w: 1,
    }),
    rightRotation: quaternion(metadataValue(bot, entity, "right_rotation", 14), {
      x: 0,
      y: 0,
      z: 0,
      w: 1,
    }),
  };
}

export function readDisplayData(
  bot: MineflayerBot,
  entity: Record<string, any>,
): EntityDisplayData {
  const transform = readEntityTransform(bot, entity);
  const rawBillboard = metadataValue(bot, entity, "billboard_render_constraints", 15);
  const brightnessRaw = metadataValue(bot, entity, "brightness_override", 16);
  const brightnessOverride =
    brightnessRaw === undefined || brightnessRaw === null || Number(brightnessRaw) < 0
      ? null
      : Number(brightnessRaw);
  return {
    ...transform,
    billboard: Math.trunc(finiteNumber(rawBillboard, 0)) & 0x03,
    brightnessOverride,
    viewRange: Math.max(0, finiteNumber(metadataValue(bot, entity, "view_range", 17), 1)),
    width: Math.max(0, finiteNumber(metadataValue(bot, entity, "width", 20), 0)),
    height: Math.max(0, finiteNumber(metadataValue(bot, entity, "height", 21), 0)),
    shadowRadius: Math.max(0, finiteNumber(metadataValue(bot, entity, "shadow_radius", 18), 0)),
    shadowStrength: Math.max(0, finiteNumber(metadataValue(bot, entity, "shadow_strength", 19), 1)),
  };
}

function normalizeTextOpacity(raw: unknown): number {
  if (raw === undefined || raw === null) return 255;
  const signed = Math.trunc(finiteNumber(raw, -1));
  const byte = signed & 0xff;
  if (byte <= 3) return 255;
  if (byte <= 26) return 0;
  return byte;
}

export function readTextDisplayData(
  bot: MineflayerBot,
  entity: Record<string, any>,
): EntityTextDisplayData | null {
  const rendered = componentToText(bot, metadataValue(bot, entity, "text", 23));
  if (!rendered?.text && !rendered?.motd) return null;
  const flags = Math.trunc(finiteNumber(metadataValue(bot, entity, "style_flags", 27), 0)) & 0xff;
  const rawBackground = metadataValue(bot, entity, "background_color", 25);
  const defaultBackground = (flags & 0x04) !== 0;
  const backgroundArgb =
    defaultBackground || rawBackground === undefined || rawBackground === null
      ? 0x40000000
      : Number(rawBackground) >>> 0;
  const rawAlign = flags & 0x18;
  const alignment: EntityTextDisplayData["alignment"] =
    rawAlign === 0x08 ? "left" : rawAlign === 0x10 ? "right" : "center";
  return {
    text: rendered?.text ?? "",
    motd: rendered?.motd ?? rendered?.text ?? "",
    lineWidth: Math.max(
      1,
      Math.trunc(finiteNumber(metadataValue(bot, entity, "line_width", 24), 200)),
    ),
    backgroundArgb,
    opacity: normalizeTextOpacity(metadataValue(bot, entity, "text_opacity", 26)),
    shadow: (flags & 0x01) !== 0,
    seeThrough: (flags & 0x02) !== 0,
    defaultBackground,
    alignment,
  };
}

export function readVelocity(entity: Record<string, any>): Vec3 | null {
  const velocity = entity.velocity;
  if (!velocity || typeof velocity !== "object") return null;
  const x = Number(velocity.x);
  const y = Number(velocity.y);
  const z = Number(velocity.z);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return new Vec3(x, y, z);
}

export function entityCategory(name: string): EntityCategory {
  const normalized = name.toLowerCase();
  if (normalized === "player") return "player";
  if (DISPLAY_ENTITY_NAMES.has(normalized)) return "display";
  if (normalized === "falling_block") return "falling_block";
  if (PHYSICS_ENTITY_NAMES.has(normalized)) return "physics";
  if (
    normalized.includes("boat") ||
    normalized.includes("raft") ||
    normalized.includes("minecart")
  ) {
    return "vehicle";
  }
  if (DECORATION_ENTITY_NAMES.has(normalized)) return "decoration";
  if (MARKER_ENTITY_NAMES.has(normalized)) return "marker";
  if (normalized === "unknown") return "other";
  return "living";
}

/** Approximate visual height used to place nametags and text display anchors. */
export function entityVisualHeight(
  bot: MineflayerBot,
  entity: Record<string, any>,
  display?: EntityDisplayData | null,
): number {
  const name = typeof entity.name === "string" ? entity.name.toLowerCase() : "";
  const baseHeight = Number(entity.height);
  const baseWidth = Number(entity.width);
  if (name === "falling_block" || name === "tnt") {
    return Math.max(1, baseHeight || 0.98);
  }
  if (name === "block_display" || name === "item_display" || name === "text_display") {
    const scaleY = Math.abs(display?.scale?.y ?? 1) || 1;
    if (display) {
      const extra = Math.max(display.height, 0);
      const base = name === "text_display" ? 0.25 : name === "block_display" ? 1 : 0.5;
      return Math.max(0.5, Math.abs(display.translation.y) + base * scaleY + extra + 0.2);
    }
    return 1;
  }
  if (Number.isFinite(baseHeight) && baseHeight > 0) return baseHeight;
  if (name === "player") return 1.8;
  if (name === "unknown" || MARKER_ENTITY_NAMES.has(name)) return 1.8;
  const width = Number.isFinite(baseWidth) && baseWidth > 0 ? baseWidth : 0.6;
  if (bot.registry?.entitiesByName?.[name]?.height) {
    return Number(bot.registry.entitiesByName[name].height);
  }
  return Math.max(0.6, width);
}
