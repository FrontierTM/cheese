import { serializeItem } from "@/main/bots/botState";
import { renderComponentText } from "@/main/bots/itemSemantics";
import { requireMineflayerDependency } from "@/main/bots/mineflayerRuntime";
import type { BotItemStack, BotWindowSnapshot } from "@/main/bots/types";

interface ItemCodec {
  registry: Record<string, any>;
  Item: (registry: unknown) => any;
}

const codecCache = new Map<string, ItemCodec | null>();

function itemCodec(version: string): ItemCodec | null {
  if (codecCache.has(version)) return codecCache.get(version) ?? null;
  try {
    const createRegistry =
      requireMineflayerDependency<(version: string) => Record<string, any>>("prismarine-registry");
    const itemLoader = requireMineflayerDependency<(registry: unknown) => any>("prismarine-item");
    const registry = createRegistry(version);
    const codec = { registry, Item: itemLoader };
    codecCache.set(version, codec);
    return codec;
  } catch {
    codecCache.set(version, null);
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isEmptyPacketSlot(raw: unknown): boolean {
  if (raw === null || raw === undefined) return true;
  if (!isRecord(raw)) return false;
  if (raw.present === false) return true;
  if (typeof raw.itemCount === "number" && raw.itemCount === 0) return true;
  if (typeof raw.blockId === "number" && raw.blockId === -1) return true;
  return raw.network_id === 0;
}

function fallbackItem(
  version: string,
  raw: Record<string, unknown>,
  slot: number,
): BotItemStack | null {
  const codec = itemCodec(version);
  const itemId = raw.itemId ?? raw.blockId ?? raw.id;
  const itemCount = typeof raw.itemCount === "number" ? raw.itemCount : 1;
  if (raw.present === false || itemCount <= 0 || itemId === -1) return null;
  let name = typeof raw.name === "string" ? raw.name : null;
  let maxDurability = 0;
  if (codec && typeof itemId === "number") {
    const definition = codec.registry.items?.[itemId];
    if (definition) {
      name = typeof definition.name === "string" ? definition.name : name;
      maxDurability = typeof definition.maxDurability === "number" ? definition.maxDurability : 0;
    }
  }
  if (!name) return null;
  const components = Array.isArray(raw.components) ? raw.components : [];
  const componentMap = new Map<string, unknown>();
  for (const component of components) {
    if (isRecord(component) && typeof component.type === "string") {
      componentMap.set(component.type, component);
    }
  }
  return serializeItem(
    {
      name: name.replace(/^minecraft:/, ""),
      count: itemCount,
      slot,
      maxDurability,
      components,
      componentMap,
      nbt: raw.nbtData ?? raw.nbt ?? null,
      customName:
        (componentMap.get("custom_name") as { data?: unknown } | undefined)?.data ??
        (componentMap.get("item_name") as { data?: unknown } | undefined)?.data,
    },
    slot,
  );
}

/** Convert a decoded protocol Slot/ItemStack into Cheese's serialized item shape. */
export function serializePacketSlot(
  version: string | undefined,
  raw: unknown,
  slot: number,
  displayFallbackSlot = slot,
): BotItemStack | null {
  if (isEmptyPacketSlot(raw)) return null;
  if (!isRecord(raw)) return null;
  if (typeof raw.name === "string" && raw.name) {
    return serializeItem(raw, slot);
  }
  const resolvedVersion = version ?? "1.21.4";
  const codec = itemCodec(resolvedVersion);
  if (codec) {
    try {
      const item = codec.Item(codec.registry).fromNotch(raw);
      if (!item) return null;
      const serialized = serializeItem(item, slot);
      return serialized ? { ...serialized, slot: displayFallbackSlot } : null;
    } catch {
      // Fall through to the registry-only fallback.
    }
  }
  return fallbackItem(resolvedVersion, raw, displayFallbackSlot);
}

export function titleFromPacket(data: Record<string, unknown>): { text: string; motd: string } {
  const source = data.windowTitle ?? data.title ?? data.window_title ?? "";
  const rendered = renderComponentText(source);
  return rendered.text || rendered.motd ? rendered : { text: "", motd: "" };
}

const CONTAINER_SLOT_COUNTS: Record<string, number> = {
  generic_9x1: 9,
  generic_9x2: 18,
  generic_9x3: 27,
  generic_9x4: 36,
  generic_9x5: 45,
  generic_9x6: 54,
  generic_3x3: 9,
  anvil: 3,
  beacon: 1,
  blast_furnace: 3,
  brewing_stand: 5,
  crafting: 10,
  dispenser: 9,
  dropper: 9,
  furnace: 3,
  hopper: 5,
  shulker_box: 27,
  smoker: 3,
  stonecutter: 2,
  villager: 3,
  grindstone: 3,
  loom: 4,
  cartography_table: 3,
  smithing: 4,
  enchantment: 2,
};

export function containerSlotsForType(type: unknown): number {
  if (typeof type !== "string") return 27;
  const short = type.split(":").pop() ?? type;
  return CONTAINER_SLOT_COUNTS[short] ?? 27;
}

export function normalizeWindowType(raw: unknown): string {
  if (typeof raw === "string" && raw) return raw;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    if (raw === 0) return "minecraft:generic_9x3";
    if (raw === 1) return "minecraft:generic_9x6";
    if (raw === 2) return "minecraft:generic_9x9";
    return `minecraft:container_type_${raw}`;
  }
  return "minecraft:container";
}

interface WindowLayout {
  inventoryStart: number;
  inventoryEnd: number;
  hotbarStart: number;
  containerSlots: number;
}

export function inferWindowLayout(windowId: number, type: string, slotCount: number): WindowLayout {
  if (windowId === 0) {
    const hotbarStart = Math.max(0, Math.min(36, slotCount - 9));
    const inventoryStart = Math.max(0, Math.min(9, hotbarStart));
    return {
      inventoryStart,
      inventoryEnd: Math.min(slotCount, hotbarStart + 9),
      hotbarStart,
      containerSlots: inventoryStart,
    };
  }
  if (slotCount >= 36) {
    const inventoryStart = slotCount - 36;
    return {
      inventoryStart,
      inventoryEnd: slotCount,
      hotbarStart: slotCount - 9,
      containerSlots: inventoryStart,
    };
  }
  const containerSlots = Math.max(slotCount, containerSlotsForType(type));
  const total = containerSlots + 36;
  return {
    inventoryStart: containerSlots,
    inventoryEnd: total,
    hotbarStart: containerSlots + 27,
    containerSlots,
  };
}

export function applyLayoutToWindow(
  window: BotWindowSnapshot,
  type: string,
  slotCount: number,
): BotWindowSnapshot {
  const layout = inferWindowLayout(window.id, type, slotCount);
  return {
    ...window,
    type,
    slots: window.slots,
    containerSlots: layout.containerSlots,
    inventoryStart: layout.inventoryStart,
    inventoryEnd: layout.inventoryEnd,
    hotbarStart: layout.hotbarStart,
  };
}
