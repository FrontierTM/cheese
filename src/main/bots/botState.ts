import { MINECRAFT_BOT_DEFAULT_MAX_HEALTH } from "./constants";
import { clamp } from "./entities/geometry";
import {
  componentToText,
  entityCategory,
  humanizeEntityName,
  isEntityInvisible,
  readNametag,
} from "./entities/metadata";
import type {
  BotActionBarState,
  BotBossBar,
  BotChatMessage,
  BotEffectState,
  BotHudState,
  BotItemStack,
  BotLifecycleState,
  BotScoreboard,
  BotScoreboardItem,
  BotTitleState,
  BotWindowSnapshot,
  BotWorldState,
  MineflayerBot,
  NearbyEntity,
  Point3,
} from "./types";

export interface HudEventState {
  chat: BotChatMessage[];
  actionBar: BotActionBarState | null;
  title: BotTitleState | null;
}

interface ChatText {
  text: string;
  motd: string;
}

export function describeBotLifecycle(state: BotLifecycleState): string {
  switch (state) {
    case "connecting":
      return "still connecting";
    case "spawning":
      return "still logging in";
    case "ready":
      return "ready";
    case "error":
      return "in an error state";
    default:
      return "disconnected";
  }
}

const ARMOR_DEFENSE: Record<string, readonly [number, number, number, number]> = {
  leather: [1, 3, 2, 1],
  golden: [2, 5, 3, 1],
  chainmail: [2, 5, 4, 1],
  iron: [2, 6, 5, 2],
  diamond: [3, 8, 6, 3],
  netherite: [3, 8, 6, 3],
};

const ARMOR_SLOTS = ["helmet", "chestplate", "leggings", "boots"] as const;

export function toFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function toPoint(value: unknown): Point3 | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  if (
    typeof source.x !== "number" ||
    typeof source.y !== "number" ||
    typeof source.z !== "number" ||
    !Number.isFinite(source.x) ||
    !Number.isFinite(source.y) ||
    !Number.isFinite(source.z)
  ) {
    return null;
  }
  return { x: source.x, y: source.y, z: source.z };
}

export function roundPoint(point: Point3): Point3 {
  return {
    x: Math.round(point.x * 1000) / 1000,
    y: Math.round(point.y * 1000) / 1000,
    z: Math.round(point.z * 1000) / 1000,
  };
}

/** Convert a prismarine-chat message, plain string, or component object into text + MOTD. */
export function chatText(value: unknown): ChatText {
  if (value === null || value === undefined) return { text: "", motd: "" };
  if (typeof value === "string") return { text: value, motd: value };
  if (typeof value !== "object") {
    const text = String(value);
    return { text, motd: text };
  }
  return componentToText(null, value) ?? { text: "", motd: "" };
}

function serializeItem(item: unknown, fallbackSlot = 0): BotItemStack | null {
  if (!item || typeof item !== "object") return null;
  const record = item as Record<string, unknown>;
  if (typeof record.name !== "string" || !record.name) return null;
  const maxDurability = toFiniteNumber(record.maxDurability, 0);
  const durabilityUsed = toFiniteNumber(record.durabilityUsed, 0);
  const customName = record.customName ? chatText(record.customName).text : null;
  const displayName =
    customName?.trim() || chatText(record.displayName).text || humanizeEntityName(record.name);
  return {
    slot: Math.trunc(toFiniteNumber(record.slot, fallbackSlot)),
    name: record.name.replace(/^minecraft:/, ""),
    displayName,
    count: Math.max(1, Math.trunc(toFiniteNumber(record.count, 1))),
    durabilityUsed: maxDurability > 0 ? clamp(durabilityUsed, 0, maxDurability) : null,
    maxDurability: maxDurability > 0 ? maxDurability : null,
    enchanted: Array.isArray(record.enchants) && record.enchants.length > 0,
    customName: customName || null,
  };
}

export function serializeWindow(window: unknown): BotWindowSnapshot | null {
  if (!window || typeof window !== "object") return null;
  const record = window as Record<string, unknown>;
  const rawSlots = Array.isArray(record.slots) ? record.slots : [];
  const slots = rawSlots.map((slot, index) => serializeItem(slot, index));
  const slotCount = slots.length;
  const hotbarStart = clamp(
    Math.trunc(toFiniteNumber(record.hotbarStart, slotCount - 9)),
    0,
    slotCount,
  );
  const fallbackInventoryStart = Math.max(0, hotbarStart - 27);
  const inventoryStart = clamp(
    Math.trunc(toFiniteNumber(record.inventoryStart, fallbackInventoryStart)),
    0,
    slotCount,
  );
  const inventoryEnd = clamp(
    Math.trunc(toFiniteNumber(record.inventoryEnd, Math.min(slotCount, hotbarStart + 9))),
    inventoryStart,
    slotCount,
  );
  const title = chatText(record.title);
  return {
    id: Math.trunc(toFiniteNumber(record.id, 0)),
    type: typeof record.type === "string" ? record.type : "minecraft:container",
    title: title.text,
    titleMotd: title.motd,
    slots,
    containerSlots: inventoryStart,
    inventoryStart,
    inventoryEnd,
    hotbarStart,
    selectedItem: serializeItem(record.selectedItem, -1),
  };
}

function coerceScoreValue(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "bigint") return Number(value);
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
}

function serializeScoreboard(scoreboard: unknown): BotScoreboard | null {
  if (!scoreboard || typeof scoreboard !== "object") return null;
  const record = scoreboard as Record<string, unknown>;
  const title = chatText(record.title);
  const rawItems = Array.isArray(record.items) ? record.items : [];
  const items: BotScoreboardItem[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const name = typeof entry.name === "string" ? entry.name : String(entry.name ?? "");
    const display = chatText(entry.displayName ?? name);
    items.push({
      name,
      displayName: display.text,
      displayMotd: display.motd,
      value: coerceScoreValue(entry.value),
    });
  }
  return {
    name: typeof record.name === "string" ? record.name : "",
    title: title.text,
    titleMotd: title.motd,
    items,
  };
}

function serializeBossBars(bot: Record<string, any>): BotBossBar[] {
  const rawBars = Array.isArray(bot.bossBars) ? bot.bossBars : [];
  const bars: BotBossBar[] = [];
  for (const raw of rawBars) {
    if (!raw || typeof raw !== "object") continue;
    const title = chatText(raw.title);
    bars.push({
      entityUUID: String(raw.entityUUID ?? raw._entityUUID ?? ""),
      title: title.text,
      titleMotd: title.motd,
      health: clamp(toFiniteNumber(raw.health, 0), 0, 1),
      color: typeof raw.color === "string" ? raw.color : "white",
      dividers: Math.trunc(toFiniteNumber(raw.dividers, 0)),
      flags: Math.trunc(toFiniteNumber(raw.flags, 0)),
      dragon: raw.isDragonBar === true || raw._isDragonBar === true,
      darkenSky: raw.shouldDarkenSky === true || raw._shouldDarkenSky === true,
      createFog: raw.createFog === true || raw._createFog === true,
    });
  }
  return bars;
}

function serializeTabList(bot: Record<string, any>) {
  const tablist = bot.tablist ?? bot.tabList;
  const header = chatText(tablist?.header);
  const footer = chatText(tablist?.footer);
  const rawPlayers =
    bot.players && typeof bot.players === "object" ? Object.values(bot.players) : [];
  const players = rawPlayers
    .map((raw) => {
      if (!raw || typeof raw !== "object") return null;
      const player = raw as Record<string, unknown>;
      const name = typeof player.username === "string" ? player.username : "";
      if (!name) return null;
      const ping =
        typeof player.ping === "number" && Number.isFinite(player.ping) ? player.ping : null;
      return {
        name,
        ping,
        gamemode: typeof player.gamemode === "string" ? player.gamemode : null,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .sort((left, right) => left.name.localeCompare(right.name))
    .slice(0, 120);
  return {
    header: header.text,
    headerMotd: header.motd,
    footer: footer.text,
    footerMotd: footer.motd,
    players,
  };
}

function serializeEffects(bot: Record<string, any>): BotEffectState[] {
  const rawEffects = bot.entity?.effects;
  if (!rawEffects || typeof rawEffects !== "object") return [];
  const registryEffects = bot.registry?.effects;
  const effects: BotEffectState[] = [];
  for (const raw of Object.values(rawEffects)) {
    if (!raw || typeof raw !== "object") continue;
    const effect = raw as Record<string, unknown>;
    const id = Math.trunc(toFiniteNumber(effect.id, 0));
    const definition = registryEffects?.[id] as Record<string, unknown> | undefined;
    const name =
      (typeof definition?.displayName === "string" && definition.displayName) ||
      (typeof definition?.name === "string" && definition.name) ||
      `Effect ${id}`;
    const durationTicks = Math.trunc(toFiniteNumber(effect.duration, 0));
    effects.push({
      id,
      name,
      amplifier: Math.max(0, Math.trunc(toFiniteNumber(effect.amplifier, 0))),
      durationTicks,
      durationSeconds: durationTicks < 0 ? -1 : Math.max(0, Math.floor(durationTicks / 20)),
    });
  }
  return effects.sort((left, right) => left.name.localeCompare(right.name));
}

function armorPointsForItem(item: BotItemStack | null): number {
  if (!item) return 0;
  if (item.name === "turtle_helmet") return 2;
  for (let index = 0; index < ARMOR_SLOTS.length; index += 1) {
    const suffix = `_${ARMOR_SLOTS[index]}`;
    if (!item.name.endsWith(suffix)) continue;
    const material = item.name.slice(0, -suffix.length);
    return ARMOR_DEFENSE[material]?.[index] ?? 0;
  }
  return 0;
}

function readArmorPoints(bot: Record<string, any>): number {
  const slots = bot.inventory?.slots;
  if (!Array.isArray(slots)) return 0;
  let total = 0;
  for (const slot of [5, 6, 7, 8]) {
    total += armorPointsForItem(serializeItem(slots[slot], slot));
  }
  return total;
}

function readHotbar(bot: Record<string, any>): Array<BotItemStack | null> {
  const slots = bot.inventory?.slots;
  if (!Array.isArray(slots)) return Array.from({ length: 9 }, () => null);
  const start = Math.trunc(toFiniteNumber(bot.inventory?.hotbarStart, slots.length - 9));
  return Array.from({ length: 9 }, (_, index) => {
    const slot = start + index;
    return serializeItem(slots[slot], slot);
  });
}

function readWorldState(bot: Record<string, any>): BotWorldState {
  const game = (bot.game ?? {}) as Record<string, unknown>;
  const time = (bot.time ?? {}) as Record<string, unknown>;
  return {
    version: typeof bot.version === "string" ? bot.version : null,
    dimension: typeof game.dimension === "string" ? game.dimension : null,
    gameMode: typeof game.gameMode === "string" ? game.gameMode : null,
    difficulty: typeof game.difficulty === "string" ? game.difficulty : null,
    hardcore: game.hardcore === true,
    minY: typeof game.minY === "number" && Number.isFinite(game.minY) ? game.minY : null,
    height: typeof game.height === "number" && Number.isFinite(game.height) ? game.height : null,
    timeOfDay:
      typeof time.timeOfDay === "number" && Number.isFinite(time.timeOfDay) ? time.timeOfDay : null,
    day: typeof time.day === "number" && Number.isFinite(time.day) ? time.day : null,
    isRaining: bot.isRaining === true,
    thunderState:
      typeof bot.thunderState === "number" && Number.isFinite(bot.thunderState)
        ? bot.thunderState
        : null,
  };
}

function activeTitle(title: BotTitleState | null, now: number): BotTitleState | null {
  if (!title) return null;
  const visibleMs =
    Math.max(0, title.fadeInTicks + title.stayTicks + title.fadeOutTicks) * 50 || 3_000;
  if (now - title.updatedAt > visibleMs) return null;
  if (!title.title && !title.subtitle) return null;
  return title;
}

export function collectHudState(
  bot: Record<string, any>,
  events: HudEventState,
  now: number,
): BotHudState {
  const hotbar = readHotbar(bot);
  const selectedSlot = clamp(Math.trunc(toFiniteNumber(bot.quickBarSlot, 0)), 0, 8);
  const heldItem = serializeItem(bot.heldItem, -1) ?? hotbar[selectedSlot] ?? null;
  const inventorySlots = Array.isArray(bot.inventory?.slots) ? bot.inventory.slots : [];
  const offhand = serializeItem(inventorySlots[45], 45);
  const experience = (bot.experience ?? {}) as Record<string, unknown>;
  const scoreboardPositions = (bot.scoreboard ?? {}) as Record<string, unknown>;
  const oxygen = clamp(toFiniteNumber(bot.oxygenLevel, 300), 0, 300);

  return {
    capturedAt: now,
    health: clamp(toFiniteNumber(bot.health, 0), 0, MINECRAFT_BOT_DEFAULT_MAX_HEALTH),
    maxHealth: MINECRAFT_BOT_DEFAULT_MAX_HEALTH,
    absorption: Math.max(0, toFiniteNumber(bot.entity?.absorption, 0)),
    food: clamp(toFiniteNumber(bot.food, 0), 0, 20),
    foodSaturation: Math.max(0, toFiniteNumber(bot.foodSaturation, 0)),
    oxygenLevel: oxygen,
    maxOxygenLevel: 300,
    armor: readArmorPoints(bot),
    experience: {
      level: Math.max(0, Math.trunc(toFiniteNumber(experience.level, 0))),
      progress: clamp(toFiniteNumber(experience.progress, 0), 0, 1),
      points: Math.max(0, Math.trunc(toFiniteNumber(experience.points, 0))),
    },
    selectedSlot,
    hotbar,
    offhand,
    heldItem,
    crosshair: true,
    bossBars: serializeBossBars(bot),
    scoreboard: {
      sidebar: serializeScoreboard(scoreboardPositions.sidebar),
      list: serializeScoreboard(scoreboardPositions.list),
      belowName: serializeScoreboard(scoreboardPositions.belowName),
    },
    chat: events.chat.slice(-30),
    actionBar: events.actionBar,
    title: activeTitle(events.title, now),
    tabList: serializeTabList(bot),
    menu: serializeWindow(bot.currentWindow),
    effects: serializeEffects(bot),
    world: readWorldState(bot),
  };
}

export function collectNearbyEntities(bot: Record<string, any>, limit = 24): NearbyEntity[] {
  const origin = toPoint(bot.entity?.position);
  const entities = bot.entities;
  if (!origin || !entities || typeof entities !== "object") return [];
  const selfId = bot.entity?.id;
  const typedBot = bot as unknown as MineflayerBot;
  const nearby: NearbyEntity[] = [];
  for (const raw of Object.values(entities)) {
    if (!raw || typeof raw !== "object") continue;
    const entity = raw as Record<string, any>;
    if (entity === bot.entity || (selfId !== undefined && entity.id === selfId)) continue;
    const position = toPoint(entity.position);
    if (!position) continue;
    const dx = position.x - origin.x;
    const dy = position.y - origin.y;
    const dz = position.z - origin.z;
    const name = typeof entity.name === "string" ? entity.name : "unknown";
    const nameTag = readNametag(typedBot, entity, "vanilla");
    nearby.push({
      id: Math.trunc(toFiniteNumber(entity.id, 0)),
      name,
      displayName:
        typeof entity.displayName === "string" && entity.displayName
          ? entity.displayName
          : humanizeEntityName(name),
      type: typeof entity.type === "string" ? entity.type : "unknown",
      category: entityCategory(name),
      username: typeof entity.username === "string" ? entity.username : null,
      nameTag: nameTag?.text ?? null,
      invisible: isEntityInvisible(typedBot, entity),
      distance: Math.round(Math.sqrt(dx * dx + dy * dy + dz * dz) * 100) / 100,
      position: roundPoint(position),
    });
  }
  return nearby.sort((left, right) => left.distance - right.distance).slice(0, limit);
}

/**
 * Wrap a bot with an empty entity map. Cheese renders entities in its own pass
 * (nametags, display blocks, falling blocks, physics poses, Bedrock models),
 * while the upstream renderer only draws terrain from this wrapper.
 */
export function withoutEntities<T extends Record<string, any>>(bot: T): T {
  const wrapper = Object.create(bot) as T;
  Object.defineProperty(wrapper, "entities", {
    value: {},
    enumerable: true,
    configurable: true,
    writable: true,
  });
  return wrapper;
}
