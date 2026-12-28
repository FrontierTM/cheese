import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import type { MineflayerBot } from "@/main/bots/types";

const require = createRequire(import.meta.url);
const mineflayerRequire = createRequire(require.resolve("mineflayer"));
const { Vec3 } = mineflayerRequire("vec3") as {
  Vec3: new (x: number, y: number, z: number) => any;
};

export function chatComponent(text: string, motd = text) {
  return {
    toString: () => text,
    toMotd: () => motd,
  };
}

export function makeItem(
  slot: number,
  name: string,
  count = 1,
  extra: Record<string, unknown> = {},
) {
  const displayName = name
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
  return { slot, name, displayName, count, ...extra };
}

export interface SyntheticWorld {
  registry: any;
  world: any;
  selfPosition: any;
}

/** Fill a chunk with four flat layers: three of stone under one of grass. */
export function fillFlatTerrain(
  chunk: { setBlockStateId(position: unknown, state: number): void },
  stone: number,
  grass: number,
): void {
  for (let x = 0; x < 16; x += 1) {
    for (let z = 0; z < 16; z += 1) {
      for (let y = 60; y <= 63; y += 1) {
        chunk.setBlockStateId(new Vec3(x, y, z), y === 63 ? grass : stone);
      }
    }
  }
}

/** Build a small textured 1.21.4 prismarine world for renderer tests. */
export function createSyntheticWorld(version = "1.21.4"): SyntheticWorld {
  const registry = mineflayerRequire("prismarine-registry")(version);
  const World = mineflayerRequire("prismarine-world")(registry);
  const Chunk = mineflayerRequire("prismarine-chunk")(registry);
  const world = new World(null).sync;
  const chunk = new Chunk({ minY: -64, worldHeight: 384 });
  fillFlatTerrain(
    chunk,
    registry.blocksByName.stone.defaultState,
    registry.blocksByName.grass_block.defaultState,
  );
  const oak = registry.blocksByName.oak_log.defaultState;
  const planks = registry.blocksByName.oak_planks.defaultState;
  const torch = registry.blocksByName.torch?.defaultState ?? 0;
  for (let y = 64; y < 73; y += 1) chunk.setBlockStateId(new Vec3(5, y, 4), oak);
  for (let x = 6; x < 10; x += 1) chunk.setBlockStateId(new Vec3(x, 65, 4), planks);
  chunk.setBlockStateId(new Vec3(8, 66, 6), torch);
  world.setColumn(0, 0, chunk);
  const selfPosition = new Vec3(8.5, 64, 10.5);
  return { registry, world, selfPosition };
}

function buildInventorySlots(): any[] {
  const slots: any[] = new Array(46).fill(null);
  slots[5] = makeItem(5, "diamond_helmet", 1, { durabilityUsed: 30, maxDurability: 363 });
  slots[6] = makeItem(6, "diamond_chestplate", 1, { durabilityUsed: 120, maxDurability: 592 });
  slots[7] = makeItem(7, "iron_leggings", 1, { durabilityUsed: 10, maxDurability: 225 });
  slots[8] = makeItem(8, "diamond_boots", 1, { durabilityUsed: 0, maxDurability: 429 });
  slots[9] = makeItem(9, "cobblestone", 64);
  slots[10] = makeItem(10, "dirt", 48);
  slots[36] = makeItem(36, "diamond_sword", 1, {
    durabilityUsed: 12,
    maxDurability: 1561,
    enchants: [{ name: "sharpness", level: 5 }],
  });
  slots[37] = makeItem(37, "golden_apple", 5);
  slots[38] = makeItem(38, "oak_planks", 32);
  slots[39] = makeItem(39, "cooked_beef", 12);
  slots[40] = makeItem(40, "ender_pearl", 16);
  slots[41] = makeItem(41, "torch", 47);
  slots[42] = makeItem(42, "water_bucket", 1);
  slots[43] = makeItem(43, "bow", 1, {
    durabilityUsed: 40,
    maxDurability: 384,
    enchants: [{ name: "power", level: 3 }],
  });
  slots[44] = makeItem(44, "iron_pickaxe", 1, { durabilityUsed: 150, maxDurability: 251 });
  slots[45] = makeItem(45, "shield", 1, { durabilityUsed: 20, maxDurability: 336 });
  return slots;
}

function buildChestSlots(inventorySlots: any[]): any[] {
  const slots: any[] = new Array(63).fill(null);
  slots[0] = makeItem(0, "diamond", 3);
  slots[1] = makeItem(1, "emerald", 12);
  slots[2] = makeItem(2, "iron_ingot", 64);
  slots[10] = makeItem(10, "golden_apple", 2);
  slots[11] = makeItem(11, "book", 1);
  for (let index = 0; index < 27; index += 1) slots[27 + index] = inventorySlots[9 + index] ?? null;
  for (let index = 0; index < 9; index += 1) slots[54 + index] = inventorySlots[36 + index] ?? null;
  return slots;
}

export interface FakeBotFixtureOptions {
  version?: string;
  withWorld?: boolean;
  withExtraEntities?: boolean;
}

export interface FakeBotFixture {
  bot: MineflayerBot;
  sent: string[];
  clickedSlots: Array<{ slot: number; mouseButton: number; mode: number }>;
  closedWindows: number[];
  controlStates: Record<string, boolean>;
  quitReasons: string[];
}

interface FakeBotState {
  entities: Record<number, any>;
  entity: any;
  player: any;
  world: any;
}

/** Create a complete fake Mineflayer bot with packet-shaped HUD state and a real prismarine world. */
export function createFakeMineflayerBot(options: FakeBotFixtureOptions = {}): FakeBotFixture {
  const version = options.version ?? "1.21.4";
  const synthetic = options.withWorld === false ? null : createSyntheticWorld(version);
  const sent: string[] = [];
  const clickedSlots: Array<{ slot: number; mouseButton: number; mode: number }> = [];
  const closedWindows: number[] = [];
  const controlStates: Record<string, boolean> = {};
  const quitReasons: string[] = [];
  const inventorySlots = buildInventorySlots();
  const chestSlots = buildChestSlots(inventorySlots);

  const state: FakeBotState = {
    entities: {},
    entity: {
      id: 1,
      name: "player",
      type: "player",
      username: "ProbeBot",
      position: synthetic?.selfPosition ?? new Vec3(8.5, 64, 10.5),
      yaw: 0.15,
      pitch: -0.1,
      height: 1.8,
      width: 0.6,
      eyeHeight: 1.62,
      effects: {
        1: { id: 1, amplifier: 1, duration: 1200 },
        10: { id: 10, amplifier: 0, duration: -1 },
      },
    },
    player: { ping: 18 },
    world: synthetic?.world ?? null,
  };
  state.entities[1] = state.entity;
  if (options.withExtraEntities) {
    state.entities[2] = {
      id: 2,
      name: "zombie",
      type: "mob",
      position: new Vec3(10.5, 64, 5.5),
      yaw: 0.5,
      pitch: 0,
      height: 1.95,
      width: 0.6,
    };
    state.entities[3] = {
      id: 3,
      name: "player",
      type: "player",
      username: "Alice",
      position: new Vec3(6.5, 64, 6.5),
      yaw: -0.4,
      pitch: 0,
      height: 1.8,
      width: 0.6,
    };
  }

  class FakeBot extends EventEmitter {
    username = "ProbeBot";
    version = version;
    registry = synthetic?.registry ?? null;
    get world() {
      return state.world;
    }
    get entity() {
      return state.entity;
    }
    get entities() {
      return state.entities;
    }
    get player() {
      return state.player;
    }
    players: Record<string, any> = {
      Alice: { username: "Alice", ping: 32, gamemode: "survival" },
      Bob: { username: "Bob", ping: 145, gamemode: "creative" },
      ProbeBot: { username: "ProbeBot", ping: 18, gamemode: "survival" },
    };
    game = {
      dimension: "overworld",
      gameMode: "survival",
      difficulty: "normal",
      hardcore: false,
      minY: -64,
      height: 384,
    };
    time = { timeOfDay: 4200, day: 12 };
    health = 17;
    food = 15;
    foodSaturation = 2;
    oxygenLevel = 180;
    experience = { level: 7, progress: 0.42, points: 140 };
    quickBarSlot = 2;
    inventory: any = {
      id: 0,
      type: "minecraft:inventory",
      title: chatComponent("Inventory"),
      slots: inventorySlots,
      inventoryStart: 9,
      inventoryEnd: 45,
      hotbarStart: 36,
    };
    get heldItem() {
      return inventorySlots[36 + this.quickBarSlot] ?? null;
    }
    currentWindow: any = {
      id: 1,
      type: "minecraft:generic_9x3",
      title: chatComponent("Supply Chest", "§6Supply Chest"),
      slots: chestSlots,
      inventoryStart: 27,
      inventoryEnd: 63,
      hotbarStart: 54,
      selectedItem: null,
    };
    scoreboard: any = {
      sidebar: {
        name: "sidebar",
        title: chatComponent("CHEESE SMP", "§6§lCHEESE SMP"),
        items: [
          { name: "kills", displayName: chatComponent("Kills", "§aKills"), value: 12 },
          { name: "deaths", displayName: chatComponent("Deaths", "§cDeaths"), value: 3 },
          { name: "coins", displayName: chatComponent("Coins", "§eCoins"), value: 2450 },
          { name: "server", displayName: chatComponent("Server", "§bplay.cheese.gg"), value: 0 },
        ],
      },
      list: null,
      belowName: null,
    };
    scoreboards: Record<string, any> = {};
    bossBars: any[] = [
      {
        entityUUID: "boss-1",
        title: chatComponent("Ender Dragon", "§c§lEnder Dragon"),
        health: 0.62,
        color: "pink",
        dividers: 0,
        flags: 2,
      },
    ];
    tablist: any = {
      header: chatComponent("CHEESE SMP", "§6§lCHEESE SMP\n§7Season 2"),
      footer: chatComponent("play.cheese.gg", "§bplay.cheese.gg"),
    };
    isRaining = false;
    thunderState = 0;

    chat(message: string) {
      sent.push(message);
    }

    whisper(username: string, message: string) {
      sent.push(`/tell ${username} ${message}`);
    }

    async look(yaw: number, pitch: number, _force?: boolean) {
      state.entity.yaw = yaw;
      state.entity.pitch = pitch;
    }

    async lookAt(point: { x: number; y: number; z: number }, force?: boolean) {
      const target = new Vec3(point.x, point.y, point.z);
      const eye = state.entity.position.offset(0, state.entity.eyeHeight ?? 1.62, 0);
      const delta = target.minus(eye);
      await this.look(
        Math.atan2(-delta.x, -delta.z),
        Math.atan2(delta.y, Math.hypot(delta.x, delta.z)),
        force,
      );
    }

    setControlState(control: string, value: boolean) {
      controlStates[control] = value;
    }

    async clickWindow(slot: number, mouseButton: number, mode: number) {
      clickedSlots.push({ slot, mouseButton, mode });
    }

    closeWindow(window: { id: number }) {
      closedWindows.push(window.id);
      this.currentWindow = null;
    }

    quit(reason?: string) {
      quitReasons.push(reason ?? "");
      this.emit("end", "quit");
    }
  }

  return {
    bot: new FakeBot() as unknown as MineflayerBot,
    sent,
    clickedSlots,
    closedWindows,
    controlStates,
    quitReasons,
  };
}

/** Emit sample chat, action bar, and title packets into a fake bot. */
export function emitSampleHudEvents(bot: MineflayerBot): void {
  bot.emit(
    "message",
    chatComponent("<Alice> Hello from packets!", "§7<§aAlice§7> §fHello from packets!"),
    "chat",
    "Alice",
    true,
  );
  bot.emit(
    "message",
    chatComponent("Server restart in 5 minutes", "§c§lServer restart in 5 minutes"),
    "system",
    null,
    false,
  );
  bot.emit(
    "message",
    chatComponent("Welcome to Cheese SMP!", "§6Welcome to §eCheese SMP§6!"),
    "system",
    null,
    false,
  );
  bot.emit("actionBar", chatComponent("Mana 80/100", "§bMana 80/100"));
  bot.emit("title", "Welcome!", "title");
  bot.emit("title", "Season 2", "subtitle");
  bot.emit("title_times", 10, 100, 20);
}
