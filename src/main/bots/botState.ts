import type { DialogView } from "@shared/minecraft";
import { compileGlobRegex } from "@shared/text/glob";
import { toJsonSafe } from "@/main/capture/preview/jsonSafe";
import { MINECRAFT_BOT_DEFAULT_MAX_HEALTH } from "./constants";
import { clamp } from "./entities/geometry";
import {
  componentToText,
  entityCategory,
  humanizeEntityName,
  isEntityInvisible,
  readNametag,
} from "./entities/metadata";
import { extractItemSemanticFields, renderComponentText } from "./itemSemantics";
import type {
  BotActionBarState,
  BotArmorSlots,
  BotBossBar,
  BotChatMessage,
  BotEffectState,
  BotEntityEquipment,
  BotEntitySnapshot,
  BotHudState,
  BotInventorySnapshot,
  BotItemStack,
  BotLifecycleState,
  BotPositionSnapshot,
  BotRotation,
  BotScoreboard,
  BotScoreboardItem,
  BotScoreboardState,
  BotTitleState,
  BotWindowSnapshot,
  BotWorldState,
  EntityQuery,
  EntityWaitFilter,
  MineflayerBot,
  NearbyEntity,
  Point3,
} from "./types";

export interface HudEventState {
  chat: BotChatMessage[];
  actionBar: BotActionBarState | null;
  title: BotTitleState | null;
  dialog?: DialogView | null;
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

export function matchesTextQuery(value: string | null | undefined, query: string): boolean {
  const needle = query.trim();
  if (!needle) return true;
  const target = value ?? "";
  if (/[*?]/.test(needle)) {
    const pattern = compileGlobRegex(needle);
    return pattern ? pattern.test(target) : false;
  }
  return target.toLowerCase().includes(needle.toLowerCase());
}

export function matchesItemQuery(item: BotItemStack | null, query: string): boolean {
  if (!item) return false;
  if (matchesTextQuery(item.name, query)) return true;
  if (matchesTextQuery(item.displayName, query)) return true;
  return matchesTextQuery(item.customName, query);
}

export function serializeItem(item: unknown, fallbackSlot = 0): BotItemStack | null {
  if (!item || typeof item !== "object") return null;
  const record = item as Record<string, unknown>;
  if (typeof record.name !== "string" || !record.name) return null;
  const maxDurability = toFiniteNumber(record.maxDurability, 0);
  const durabilityUsed = toFiniteNumber(record.durabilityUsed, 0);
  const customName = record.customName ? renderComponentText(record.customName).text : null;
  const displayName =
    customName?.trim() ||
    renderComponentText(record.displayName).text ||
    humanizeEntityName(record.name);
  let enchanted = Array.isArray(record.enchants) && record.enchants.length > 0;
  if (!enchanted) {
    try {
      const componentMap = record.componentMap;
      if (componentMap instanceof Map) {
        enchanted = componentMap.has("enchantments") || componentMap.has("stored_enchantments");
      }
    } catch {
      // Some item proxies expose throwing getters; keep the NBT/array result.
    }
  }
  const semantics = extractItemSemanticFields(record);
  return {
    slot: Math.trunc(toFiniteNumber(record.slot, fallbackSlot)),
    name: record.name.replace(/^minecraft:/, ""),
    displayName,
    count: Math.max(1, Math.trunc(toFiniteNumber(record.count, 1))),
    durabilityUsed: maxDurability > 0 ? clamp(durabilityUsed, 0, maxDurability) : null,
    maxDurability: maxDurability > 0 ? maxDurability : null,
    enchanted,
    customName: customName || null,
    lore: semantics.lore,
    loreMotd: semantics.loreMotd,
    customData: semantics.customData,
    pdc: semantics.pdc,
  };
}

function serializeSlots(record: Record<string, unknown>): {
  slots: Array<BotItemStack | null>;
  hotbarStart: number;
  inventoryStart: number;
  inventoryEnd: number;
} {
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
  return { slots, hotbarStart, inventoryStart, inventoryEnd };
}

export function serializeWindow(window: unknown): BotWindowSnapshot | null {
  if (!window || typeof window !== "object") return null;
  const record = window as Record<string, unknown>;
  const { slots, hotbarStart, inventoryStart, inventoryEnd } = serializeSlots(record);
  const title = chatText(record.title);
  const cursorItem = serializeItem(record.selectedItem, -1);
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
    cursorItem,
  };
}

export function collectInventorySnapshot(bot: Record<string, any>): BotInventorySnapshot {
  const window = bot.inventory as Record<string, unknown> | undefined;
  const record = window && typeof window === "object" ? window : {};
  const { slots, hotbarStart, inventoryStart, inventoryEnd } = serializeSlots(record);
  const selectedSlot = clamp(Math.trunc(toFiniteNumber(bot.quickBarSlot, 0)), 0, 8);
  const hotbar = Array.from({ length: 9 }, (_, index) => slots[hotbarStart + index] ?? null);
  const main = slots.slice(inventoryStart, Math.max(inventoryStart, hotbarStart));
  const armor: BotArmorSlots = {
    helmet: slots[5] ?? null,
    chestplate: slots[6] ?? null,
    leggings: slots[7] ?? null,
    boots: slots[8] ?? null,
  };
  const offhand = slots[45] ?? null;
  const heldItem = serializeItem(bot.heldItem, -1) ?? slots[hotbarStart + selectedSlot] ?? null;
  const title = chatText(record.title);
  return {
    id: Math.trunc(toFiniteNumber(record.id, 0)),
    type: typeof record.type === "string" ? record.type : "minecraft:inventory",
    title: title.text,
    titleMotd: title.motd,
    selectedSlot,
    heldItem,
    cursorItem: serializeItem(record.selectedItem, -1),
    offhand,
    armor,
    slots,
    main,
    hotbar,
    inventoryStart,
    inventoryEnd,
    hotbarStart,
  };
}

function roundDegrees(radians: number): number {
  return Math.round(((radians * 180) / Math.PI) * 100) / 100;
}

function facingFromYaw(yaw: number): string {
  const directions = [
    "north",
    "northeast",
    "east",
    "southeast",
    "south",
    "southwest",
    "west",
    "northwest",
  ];
  const index =
    ((Math.round(-yaw / (Math.PI / 4)) % directions.length) + directions.length) %
    directions.length;
  return directions[index] ?? "north";
}

export function collectPositionSnapshot(bot: Record<string, any>): BotPositionSnapshot {
  const entity = (bot.entity ?? {}) as Record<string, unknown>;
  const position = toPoint(entity.position);
  const velocity = toPoint(entity.velocity);
  const yaw = typeof entity.yaw === "number" && Number.isFinite(entity.yaw) ? entity.yaw : null;
  const pitch =
    typeof entity.pitch === "number" && Number.isFinite(entity.pitch) ? entity.pitch : null;
  const rotation: BotRotation | null =
    yaw !== null && pitch !== null
      ? {
          yawRadians: yaw,
          pitchRadians: pitch,
          yawDegrees: roundDegrees(yaw),
          pitchDegrees: roundDegrees(pitch),
        }
      : null;
  const eyeHeight = toFiniteNumber(entity.eyeHeight, 1.62);
  const eyePosition =
    position !== null
      ? {
          x: position.x,
          y: position.y + eyeHeight,
          z: position.z,
        }
      : null;
  const dimension =
    typeof bot.game?.dimension === "string" && bot.game.dimension ? bot.game.dimension : null;
  return {
    position,
    velocity,
    rotation,
    onGround: typeof entity.onGround === "boolean" ? entity.onGround : null,
    dimension,
    eyeHeight: position !== null ? eyeHeight : null,
    eyePosition,
    blockPosition: position
      ? { x: Math.floor(position.x), y: Math.floor(position.y), z: Math.floor(position.z) }
      : null,
    chunk: position ? { x: Math.floor(position.x / 16), z: Math.floor(position.z / 16) } : null,
    facing: rotation ? facingFromYaw(rotation.yawRadians) : null,
  };
}

function coerceScoreValue(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "bigint") return Number(value);
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
}

export function serializeScoreboard(scoreboard: unknown): BotScoreboard | null {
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

export function collectScoreboardState(bot: Record<string, any>): BotScoreboardState {
  const scoreboardPositions = (bot.scoreboard ?? {}) as Record<string, unknown>;
  return {
    sidebar: serializeScoreboard(scoreboardPositions.sidebar),
    list: serializeScoreboard(scoreboardPositions.list),
    belowName: serializeScoreboard(scoreboardPositions.belowName),
  };
}

export function collectTabList(bot: Record<string, any>) {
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
      const display = player.displayName ? chatText(player.displayName) : null;
      return {
        name,
        ...(display?.text && display.text !== name ? { displayName: display.text } : {}),
        ...(display?.motd && display.motd !== name ? { displayNameMotd: display.motd } : {}),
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

export function activeTitle(title: BotTitleState | null, now: number): BotTitleState | null {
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
    scoreboard: collectScoreboardState(bot),
    chat: events.chat.slice(-30),
    actionBar: events.actionBar,
    title: activeTitle(events.title, now),
    tabList: collectTabList(bot),
    menu: serializeWindow(bot.currentWindow),
    dialog: events.dialog ?? null,
    effects: serializeEffects(bot),
    world: readWorldState(bot),
  };
}

interface DescribedEntity {
  raw: Record<string, any>;
  summary: NearbyEntity;
  distance: number;
}

function describeEntity(
  bot: Record<string, any>,
  raw: unknown,
  origin: Point3,
  allowSelf = false,
): DescribedEntity | null {
  if (!raw || typeof raw !== "object") return null;
  const entity = raw as Record<string, any>;
  const selfId = bot.entity?.id;
  if (!allowSelf && (entity === bot.entity || (selfId !== undefined && entity.id === selfId))) {
    return null;
  }
  const position = toPoint(entity.position);
  if (!position) return null;
  const dx = position.x - origin.x;
  const dy = position.y - origin.y;
  const dz = position.z - origin.z;
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const name = typeof entity.name === "string" ? entity.name : "unknown";
  const displayName =
    typeof entity.displayName === "string" && entity.displayName
      ? entity.displayName
      : humanizeEntityName(name);
  const typedBot = bot as unknown as MineflayerBot;
  const nameTag = readNametag(typedBot, entity, "vanilla");
  const username = typeof entity.username === "string" ? entity.username : null;
  const category = entityCategory(name);
  return {
    raw: entity,
    distance,
    summary: {
      id: Math.trunc(toFiniteNumber(entity.id, 0)),
      name,
      displayName,
      type: typeof entity.type === "string" ? entity.type : "unknown",
      category,
      username,
      nameTag: nameTag?.text ?? null,
      invisible: isEntityInvisible(typedBot, entity),
      distance: Math.round(distance * 100) / 100,
      position: roundPoint(position),
    },
  };
}

export function entityMatchesFilter(entity: NearbyEntity, filter: EntityWaitFilter): boolean {
  if (filter.entityId !== undefined && entity.id !== filter.entityId) return false;
  if (entity.distance > filter.maxDistance) return false;
  if (filter.category && !matchesTextQuery(entity.category, filter.category)) return false;
  if (filter.username && !matchesTextQuery(entity.username, filter.username)) return false;
  if (filter.name) {
    const haystack = `${entity.name}\n${entity.displayName}\n${entity.nameTag ?? ""}`;
    if (!matchesTextQuery(haystack, filter.name)) return false;
  }
  return true;
}

export function findEntity(bot: Record<string, any>, entityId: number): Record<string, any> | null {
  const entities = bot.entities;
  if (!entities || typeof entities !== "object") return null;
  const entity = (entities as Record<string, unknown>)[entityId];
  return entity && typeof entity === "object" ? (entity as Record<string, any>) : null;
}

function serializeEntityEquipment(
  bot: Record<string, any>,
  entity: Record<string, any>,
): BotEntityEquipment {
  const raw = Array.isArray(entity.equipment) ? entity.equipment : [];
  const typedBot = bot as unknown as MineflayerBot;
  const hasOffhand = typedBot.supportFeature?.("doesntHaveOffHandSlot") !== true;
  const slot = (index: number) => serializeItem(raw[index], index);
  if (hasOffhand) {
    return {
      heldItem: slot(0),
      offhand: slot(1),
      boots: slot(2),
      leggings: slot(3),
      chestplate: slot(4),
      helmet: slot(5),
    };
  }
  return {
    heldItem: slot(0),
    offhand: null,
    boots: slot(1),
    leggings: slot(2),
    chestplate: slot(3),
    helmet: slot(4),
  };
}

function serializeEntityDetails(
  bot: Record<string, any>,
  described: DescribedEntity,
): BotEntitySnapshot {
  const entity = described.raw;
  const yaw = typeof entity.yaw === "number" && Number.isFinite(entity.yaw) ? entity.yaw : null;
  const pitch =
    typeof entity.pitch === "number" && Number.isFinite(entity.pitch) ? entity.pitch : null;
  const rotation =
    yaw !== null && pitch !== null
      ? {
          yawRadians: yaw,
          pitchRadians: pitch,
          yawDegrees: roundDegrees(yaw),
          pitchDegrees: roundDegrees(pitch),
        }
      : null;
  return {
    ...described.summary,
    uuid: typeof entity.uuid === "string" ? entity.uuid : null,
    velocity: toPoint(entity.velocity),
    rotation,
    height:
      typeof entity.height === "number" && Number.isFinite(entity.height) ? entity.height : null,
    width: typeof entity.width === "number" && Number.isFinite(entity.width) ? entity.width : null,
    eyeHeight:
      typeof entity.eyeHeight === "number" && Number.isFinite(entity.eyeHeight)
        ? entity.eyeHeight
        : null,
    onGround: typeof entity.onGround === "boolean" ? entity.onGround : null,
    health:
      typeof entity.health === "number" && Number.isFinite(entity.health) ? entity.health : null,
    equipment: serializeEntityEquipment(bot, entity),
    metadata: toJsonSafe(entity.metadata ?? null),
  };
}

export function collectEntityMatches(
  bot: Record<string, any>,
  query: EntityQuery = {},
): { entities: NearbyEntity[]; total: number } {
  const origin = toPoint(bot.entity?.position);
  const entities = bot.entities;
  if (!origin || !entities || typeof entities !== "object") return { entities: [], total: 0 };
  const maxDistance =
    query.maxDistance !== undefined && Number.isFinite(query.maxDistance)
      ? Math.max(0, query.maxDistance)
      : Number.POSITIVE_INFINITY;
  const limit = Math.max(1, Math.min(500, Math.trunc(query.limit ?? 24)));
  const nearby: NearbyEntity[] = [];
  for (const raw of Object.values(entities)) {
    const described = describeEntity(bot, raw, origin);
    if (!described) continue;
    const entity = described.summary;
    if (entity.distance > maxDistance) continue;
    if (query.category && !matchesTextQuery(entity.category, query.category)) continue;
    if (query.username && !matchesTextQuery(entity.username, query.username)) continue;
    if (query.name) {
      const haystack = `${entity.name}\n${entity.displayName}\n${entity.nameTag ?? ""}`;
      if (!matchesTextQuery(haystack, query.name)) continue;
    }
    nearby.push(entity);
  }
  nearby.sort((left, right) => left.distance - right.distance);
  return { entities: nearby.slice(0, limit), total: nearby.length };
}

export function collectEntityDetails(
  bot: Record<string, any>,
  entityId: number,
): BotEntitySnapshot | null {
  const origin = toPoint(bot.entity?.position);
  if (!origin) return null;
  const raw = findEntity(bot, entityId);
  if (!raw) return null;
  const described = describeEntity(bot, raw, origin, true);
  return described ? serializeEntityDetails(bot, described) : null;
}

export function collectEntityDetailsMatches(
  bot: Record<string, any>,
  filter: EntityWaitFilter,
): { entities: BotEntitySnapshot[]; total: number } {
  const origin = toPoint(bot.entity?.position);
  const entities = bot.entities;
  if (!origin || !entities || typeof entities !== "object") {
    return { entities: [], total: 0 };
  }
  const matches: Array<{ entity: BotEntitySnapshot; distance: number }> = [];
  for (const raw of Object.values(entities)) {
    const described = describeEntity(bot, raw, origin);
    if (!described) continue;
    if (!entityMatchesFilter(described.summary, filter)) continue;
    matches.push({ entity: serializeEntityDetails(bot, described), distance: described.distance });
  }
  matches.sort((left, right) => left.distance - right.distance);
  return { entities: matches.map((entry) => entry.entity), total: matches.length };
}

export function collectNearbyEntities(bot: Record<string, any>, limit = 24): NearbyEntity[] {
  return collectEntityMatches(bot, { limit }).entities;
}

const entityFreeWrappers = new WeakMap<object, Record<string, any>>();

/**
 * Wrap a bot with an empty entity map. Cheese renders entities in its own pass
 * (nametags, display blocks, falling blocks, physics poses, Bedrock models),
 * while the upstream renderer only draws terrain from this wrapper. The wrapper
 * is cached per bot because the renderer attaches per-bot listeners to it.
 */
export function withoutEntities<T extends Record<string, any>>(bot: T): T {
  const cached = entityFreeWrappers.get(bot);
  if (cached) return cached as T;
  const wrapper = Object.create(bot) as T;
  Object.defineProperty(wrapper, "entities", {
    value: {},
    enumerable: true,
    configurable: true,
    writable: true,
  });
  entityFreeWrappers.set(bot, wrapper);
  return wrapper;
}
