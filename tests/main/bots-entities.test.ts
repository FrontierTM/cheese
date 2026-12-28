import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { BotService } from "@/main/bots/BotService";
import {
  entityCategory,
  readBlockState,
  readDisplayData,
  readItemStack,
  readNametag,
  readTextDisplayData,
} from "@/main/bots/entities/metadata";
import { createFakeMineflayerBot } from "../support/botFixtures";

function nbtText(text: string, color?: string) {
  return {
    type: "compound",
    value: {
      text: { type: "string", value: text },
      ...(color ? { color: { type: "string", value: color } } : {}),
    },
  };
}

function metadataFromNames(
  registry: any,
  entityName: string,
  fields: Record<string, unknown>,
): Record<string | number, unknown> {
  const keys: string[] = registry?.entitiesByName?.[entityName]?.metadataKeys ?? [];
  const metadata: Record<string | number, unknown> = {};
  for (const [name, value] of Object.entries(fields)) {
    const index = keys.indexOf(name);
    metadata[index >= 0 ? index : name] = value;
  }
  return metadata;
}

function differenceCount(left: PNG, right: PNG, step = 1): number {
  let changed = 0;
  for (let index = 0; index < left.data.length; index += 4 * step) {
    if (
      left.data[index] !== right.data[index] ||
      left.data[index + 1] !== right.data[index + 1] ||
      left.data[index + 2] !== right.data[index + 2]
    ) {
      changed += 1;
    }
  }
  return changed;
}

function makeEntity(
  bot: any,
  id: number,
  name: string,
  x: number,
  y: number,
  z: number,
  extra: Record<string, unknown> = {},
) {
  const position = bot.entity.position.clone();
  position.x = x;
  position.y = y;
  position.z = z;
  return {
    id,
    name,
    type: "other",
    position,
    yaw: 0,
    pitch: 0,
    width: 0.6,
    height: 1.8,
    metadata: {},
    ...extra,
  };
}

function addEntityShowcase(bot: any) {
  const registry = bot.registry;
  const defaultState = (name: string) => registry.blocksByName[name].defaultState;
  const itemStack = (name: string, count = 1, withPresent = false) => ({
    ...(withPresent ? { present: true } : {}),
    itemId: registry.itemsByName[name].id,
    itemCount: count,
  });
  const displayTransform = {
    translation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    left_rotation: { x: 0, y: 0, z: 0, w: 1 },
    right_rotation: { x: 0, y: 0, z: 0, w: 1 },
    billboard_render_constraints: 0,
    brightness_override: -1,
    view_range: 2,
  };
  const entities: Record<number, any> = {};

  entities[101] = makeEntity(bot, 101, "player", 7.2, 64, 6.2, {
    type: "player",
    username: "Alice",
    height: 1.8,
    width: 0.6,
  });
  entities[102] = makeEntity(bot, 102, "zombie", 9.9, 64, 5.8, {
    type: "mob",
    height: 1.95,
    width: 0.6,
    metadata: metadataFromNames(registry, "zombie", {
      custom_name: nbtText("Bob the Zombie", "red"),
      custom_name_visible: true,
    }),
  });
  entities[103] = makeEntity(bot, 103, "falling_block", 7.1, 65.2, 7.2, {
    objectData: defaultState("gravel"),
    height: 0.98,
    width: 0.98,
  });
  entities[104] = makeEntity(bot, 104, "tnt", 10.0, 65.0, 7.0, {
    height: 0.98,
    width: 0.98,
    metadata: metadataFromNames(registry, "tnt", { fuse: 40 }),
  });
  entities[105] = makeEntity(bot, 105, "block_display", 6.6, 64.6, 8.4, {
    metadata: metadataFromNames(registry, "block_display", {
      ...displayTransform,
      translation: { x: 0, y: 0.4, z: 0 },
      scale: { x: 0.55, y: 0.55, z: 0.55 },
      block_state: defaultState("crafting_table"),
    }),
  });
  entities[106] = makeEntity(bot, 106, "item_display", 8.5, 65.4, 6.8, {
    metadata: metadataFromNames(registry, "item_display", {
      ...displayTransform,
      scale: { x: 0.7, y: 0.7, z: 0.7 },
      billboard_render_constraints: 3,
      item_stack: itemStack("golden_apple"),
    }),
  });
  entities[107] = makeEntity(bot, 107, "text_display", 8.3, 66.1, 5.5, {
    metadata: metadataFromNames(registry, "text_display", {
      ...displayTransform,
      scale: { x: 0.8, y: 0.8, z: 0.8 },
      billboard_render_constraints: 3,
      text: nbtText("Cheese Arena", "gold"),
      line_width: 200,
      background_color: 0x60101018,
      text_opacity: -1,
      style_flags: 0x01,
    }),
  });
  entities[108] = makeEntity(bot, 108, "arrow", 9.2, 65.3, 8.6, {
    width: 0.5,
    height: 0.5,
    velocity: { x: 0.6, y: 0.1, z: -0.8 },
  });
  entities[109] = makeEntity(bot, 109, "spectral_arrow", 7.4, 65.15, 8.7, {
    width: 0.5,
    height: 0.5,
    velocity: { x: -0.2, y: 0.05, z: -0.9 },
  });
  entities[110] = makeEntity(bot, 110, "snowball", 6.6, 65.3, 7.8, {
    width: 0.25,
    height: 0.25,
    velocity: { x: 0.1, y: -0.1, z: -0.6 },
  });
  entities[111] = makeEntity(bot, 111, "fireball", 10.3, 65.7, 7.7, {
    width: 1,
    height: 1,
    velocity: { x: -0.1, y: 0, z: -0.4 },
  });
  entities[112] = makeEntity(bot, 112, "end_crystal", 11.2, 64, 6.0, {
    width: 2,
    height: 2,
  });
  entities[113] = makeEntity(bot, 113, "item", 9.5, 64, 9.2, {
    width: 0.25,
    height: 0.25,
    metadata: metadataFromNames(registry, "item", {
      item: itemStack("diamond"),
    }),
  });
  entities[114] = makeEntity(bot, 114, "item", 8.05, 64, 9.0, {
    width: 0.25,
    height: 0.25,
    metadata: metadataFromNames(registry, "item", {
      item: itemStack("oak_planks"),
    }),
  });
  entities[115] = makeEntity(bot, 115, "experience_orb", 7.2, 64, 9.1, {
    width: 0.5,
    height: 0.5,
  });
  entities[116] = makeEntity(bot, 116, "oak_boat", 5.7, 64, 8.9, {
    width: 1.375,
    height: 0.5625,
  });
  entities[117] = makeEntity(bot, 117, "furnace_minecart", 10.7, 64, 9.0, {
    width: 0.98,
    height: 0.7,
  });
  entities[118] = makeEntity(bot, 118, "item_frame", 5.5, 65.5, 7.2, {
    width: 0.5,
    height: 0.5,
    metadata: metadataFromNames(registry, "item_frame", {
      item: itemStack("diamond_sword"),
    }),
  });
  entities[119] = makeEntity(bot, 119, "painting", 10.8, 65.8, 6.8, {
    width: 0.5,
    height: 0.5,
    metadata: metadataFromNames(registry, "painting", {
      painting_variant: { width: 1, height: 1, assetId: "skull_and_roses" },
    }),
  });
  entities[120] = makeEntity(bot, 120, "evoker_fangs", 9.0, 64, 8.9, {
    width: 0.5,
    height: 0.8,
  });
  entities[121] = makeEntity(bot, 121, "trident", 8.3, 65.0, 9.2, {
    width: 0.5,
    height: 0.5,
    velocity: { x: 0, y: 0.3, z: -0.7 },
  });
  entities[122] = makeEntity(bot, 122, "area_effect_cloud", 6.4, 64, 9.3, {
    width: 6,
    height: 0.5,
    metadata: metadataFromNames(registry, "area_effect_cloud", { radius: 1.2 }),
  });
  entities[123] = makeEntity(bot, 123, "ominous_item_spawner", 9.9, 64, 9.4, {
    width: 0.25,
    height: 0.25,
    metadata: metadataFromNames(registry, "ominous_item_spawner", {
      item: itemStack("emerald"),
    }),
  });
  Object.assign(bot.entities, entities);
  return entities;
}

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `cheese-${prefix}-`));
}

async function launchShowcase() {
  const root = makeTempDir("bot-entities");
  const fixture = createFakeMineflayerBot({ withExtraEntities: false });
  const entities = addEntityShowcase(fixture.bot);
  const service = new BotService({
    dataDir: join(root, "data"),
    downloadsDir: join(root, "downloads"),
    now: () => 1_800_000_000_000,
    getAccounts: () => [],
    getSelectedAccountId: () => null,
    getPreferredVersion: () => "1.21.4",
    botFactory: () => {
      setTimeout(() => {
        fixture.bot.emit("login");
        fixture.bot.emit("spawn");
      }, 5);
      return fixture.bot;
    },
  });
  const launched = await service.launchBot(
    { host: "127.0.0.1", port: 25565, username: "ProbeBot", version: "1.21.4" },
    { waitForSpawn: true, spawnTimeoutMs: 5000 },
  );
  expect(launched.info.state).toBe("ready");
  return { root, service, fixture, entities };
}

describe("entity metadata, nametags, display entities, and physics", () => {
  test("reads nametags, block states, item stacks, display transforms, and text display flags", () => {
    const fixture = createFakeMineflayerBot();
    const bot = fixture.bot;
    const registry = bot.registry;
    const zombie = {
      id: 2,
      name: "zombie",
      type: "mob",
      position: bot.entity.position.clone(),
      metadata: metadataFromNames(registry, "zombie", {
        custom_name: nbtText("Bob", "red"),
        custom_name_visible: true,
      }),
    };
    expect(readNametag(bot, zombie, "vanilla")).toEqual({
      text: "Bob",
      motd: "\u00a7cBob",
      source: "custom",
    });
    expect(readNametag(bot, zombie, "off")).toBeNull();

    const hiddenName = {
      ...zombie,
      metadata: metadataFromNames(registry, "zombie", {
        custom_name: nbtText("Hidden"),
        custom_name_visible: false,
      }),
    };
    expect(readNametag(bot, hiddenName, "vanilla")).toBeNull();
    expect(readNametag(bot, hiddenName, "all")?.text).toBe("Hidden");

    const unnamed = {
      ...zombie,
      displayName: "Zombie",
      metadata: {},
    };
    expect(readNametag(bot, unnamed, "vanilla")).toBeNull();
    expect(readNametag(bot, unnamed, "all")).toEqual({
      text: "Zombie",
      motd: "Zombie",
      source: "fallback",
    });

    const sneakingPlayer = {
      id: 3,
      name: "player",
      type: "player",
      username: "Alice",
      metadata: { 0: 0x02 },
    };
    expect(readNametag(bot, sneakingPlayer, "vanilla")).toBeNull();
    expect(readNametag(bot, sneakingPlayer, "all")).toEqual({
      text: "Alice",
      motd: "Alice",
      source: "player",
    });

    const gravel = readBlockState(bot, registry.blocksByName.gravel.defaultState);
    expect(gravel).toMatchObject({ name: "gravel" });
    const oakLog = readBlockState(bot, registry.blocksByName.oak_log.defaultState);
    expect(oakLog).toMatchObject({ name: "oak_log", properties: { axis: "y" } });
    expect(readBlockState(bot, registry.blocksByName.oak_log.minStateId)?.properties).toEqual({
      axis: "x",
    });
    expect(
      readBlockState(bot, {
        Name: "minecraft:oak_stairs",
        Properties: { facing: { type: "string", value: "east" } },
      }),
    ).toMatchObject({ name: "oak_stairs", properties: { facing: "east" } });
    expect(
      readBlockState(bot, {
        type: "compound",
        value: {
          Name: { type: "string", value: "minecraft:oak_stairs" },
          Properties: {
            type: "compound",
            value: { facing: { type: "string", value: "west" } },
          },
        },
      }),
    ).toMatchObject({ name: "oak_stairs", properties: { facing: "west" } });

    const diamondId = registry.itemsByName.diamond.id;
    expect(readItemStack(bot, { present: false, itemId: diamondId, itemCount: 1 })).toBeNull();
    expect(readItemStack(bot, { present: true, itemId: diamondId, itemCount: 3 })).toEqual({
      name: "diamond",
      count: 3,
    });
    expect(readItemStack(bot, { itemId: diamondId, itemCount: 2, components: [] })).toEqual({
      name: "diamond",
      count: 2,
    });
    expect(readItemStack(bot, { itemId: "minecraft:emerald", itemCount: 7 })).toEqual({
      name: "emerald",
      count: 7,
    });

    const display = readDisplayData(bot, {
      name: "block_display",
      metadata: metadataFromNames(registry, "block_display", {
        translation: { x: 1, y: 2, z: 3 },
        scale: { x: 0.5, y: 0.25, z: 1.5 },
        left_rotation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 },
        right_rotation: { x: 0, y: 0, z: 0, w: 1 },
        billboard_render_constraints: 1,
        brightness_override: 0x0f00f0,
        view_range: 2.5,
        width: 3,
        height: 4,
      }),
    });
    expect(display).toMatchObject({
      translation: { x: 1, y: 2, z: 3 },
      scale: { x: 0.5, y: 0.25, z: 1.5 },
      billboard: 1,
      brightnessOverride: 0x0f00f0,
      viewRange: 2.5,
      width: 3,
      height: 4,
    });
    expect(display.leftRotation.y).toBeCloseTo(Math.SQRT1_2);

    const textDisplay = readTextDisplayData(bot, {
      name: "text_display",
      metadata: metadataFromNames(registry, "text_display", {
        text: nbtText("Line one\nLine two", "gold"),
        line_width: 120,
        background_color: 0x80112233,
        text_opacity: 180,
        style_flags: 0x01 | 0x02 | 0x10,
      }),
    });
    expect(textDisplay).toMatchObject({
      text: "Line one\nLine two",
      motd: "\u00a76Line one\nLine two",
      lineWidth: 120,
      backgroundArgb: 0x80112233,
      opacity: 180,
      shadow: true,
      seeThrough: true,
      defaultBackground: false,
      alignment: "right",
    });
    const lowOpacity = readTextDisplayData(bot, {
      name: "text_display",
      metadata: metadataFromNames(registry, "text_display", {
        text: nbtText("Faint"),
        text_opacity: 10,
      }),
    });
    expect(lowOpacity?.opacity).toBe(0);

    expect(entityCategory("player")).toBe("player");
    expect(entityCategory("zombie")).toBe("living");
    expect(entityCategory("block_display")).toBe("display");
    expect(entityCategory("falling_block")).toBe("falling_block");
    expect(entityCategory("tnt")).toBe("physics");
    expect(entityCategory("arrow")).toBe("physics");
    expect(entityCategory("oak_boat")).toBe("vehicle");
    expect(entityCategory("item_frame")).toBe("decoration");
    expect(entityCategory("marker")).toBe("marker");
  });

  test("renders every entity category, all nametag modes, and physics-driven changes", async () => {
    const { root, service, entities, fixture } = await launchShowcase();
    try {
      const snapshot = service.getSnapshot();
      const byName = new Map(snapshot.nearbyEntities.map((entry) => [entry.name, entry]));
      expect(byName.get("zombie")).toMatchObject({
        category: "living",
        nameTag: "Bob the Zombie",
      });
      expect(byName.get("player")).toMatchObject({ category: "player", nameTag: "Alice" });
      expect(byName.get("falling_block")?.category).toBe("falling_block");
      expect(byName.get("block_display")?.category).toBe("display");
      expect(byName.get("text_display")?.category).toBe("display");
      expect(byName.get("arrow")?.category).toBe("physics");
      expect(byName.get("oak_boat")?.category).toBe("vehicle");
      expect(byName.get("item_frame")?.category).toBe("decoration");
      for (const name of [
        "block_display",
        "item_display",
        "text_display",
        "falling_block",
        "tnt",
        "arrow",
        "spectral_arrow",
        "snowball",
        "fireball",
        "end_crystal",
        "experience_orb",
        "oak_boat",
        "furnace_minecart",
        "item_frame",
        "painting",
        "evoker_fangs",
        "trident",
        "area_effect_cloud",
        "ominous_item_spawner",
      ]) {
        expect(byName.has(name)).toBe(true);
      }

      const off = await service.captureScreenshot(undefined, {
        width: 640,
        height: 360,
        includeHud: false,
        format: "png",
        save: false,
        nametags: "off",
      });
      const vanilla = await service.captureScreenshot(undefined, {
        width: 640,
        height: 360,
        includeHud: false,
        format: "png",
        save: false,
        nametags: "vanilla",
      });
      const all = await service.captureScreenshot(undefined, {
        width: 640,
        height: 360,
        includeHud: false,
        format: "png",
        save: false,
        nametags: "all",
      });
      const expectedRendered = Object.keys(entities).length;
      expect(vanilla.entities).toMatchObject({
        included: true,
        rendered: expectedRendered,
        nametags: 2,
        displayEntities: 3,
        textDisplays: 1,
      });
      expect(vanilla.entities.physicsEntities).toBeGreaterThanOrEqual(12);
      expect(off.entities.nametags).toBe(0);
      expect(all.entities.nametags).toBeGreaterThan(vanilla.entities.nametags);
      expect(all.entities.nametags).toBeLessThanOrEqual(expectedRendered);

      const offPng = PNG.sync.read(off.image);
      const vanillaPng = PNG.sync.read(vanilla.image);
      const allPng = PNG.sync.read(all.image);
      expect(offPng.width).toBe(640);
      expect(offPng.height).toBe(360);
      expect(differenceCount(vanillaPng, offPng)).toBeGreaterThan(50);
      expect(differenceCount(allPng, vanillaPng)).toBeGreaterThan(50);

      // Terrain-only baseline proves entities and display/falling-block geometry are painted.
      const saved = { ...fixture.bot.entities };
      for (const id of Object.keys(entities)) delete fixture.bot.entities[Number(id)];
      const terrainOnly = await service.captureScreenshot(undefined, {
        width: 640,
        height: 360,
        includeHud: false,
        format: "png",
        save: false,
        nametags: "off",
      });
      Object.assign(fixture.bot.entities, saved);
      expect(terrainOnly.entities.rendered).toBe(0);
      const terrainPng = PNG.sync.read(terrainOnly.image);
      let entityPixels = 0;
      for (let y = 40; y < 330; y += 1) {
        for (let x = 20; x < 620; x += 1) {
          const index = (y * 640 + x) * 4;
          if (
            terrainPng.data[index] !== offPng.data[index] ||
            terrainPng.data[index + 1] !== offPng.data[index + 1] ||
            terrainPng.data[index + 2] !== offPng.data[index + 2]
          ) {
            entityPixels += 1;
          }
        }
      }
      expect(entityPixels).toBeGreaterThan(5000);

      // Physics-driven pose: reversing the arrow velocity and changing the TNT fuse alters the frame.
      const arrow = fixture.bot.entities[108];
      const tnt = fixture.bot.entities[104];
      arrow.velocity.x = -0.8;
      arrow.velocity.z = -0.3;
      tnt.metadata[8] = 5;
      const changed = await service.captureScreenshot(undefined, {
        width: 640,
        height: 360,
        includeHud: false,
        format: "png",
        save: false,
        nametags: "off",
      });
      expect(changed.entities.physicsEntities).toBe(vanilla.entities.physicsEntities);
      expect(differenceCount(PNG.sync.read(changed.image), offPng)).toBeGreaterThan(20);

      const panorama = await service.capturePanorama(undefined, {
        width: 160,
        height: 90,
        faces: 2,
        includeHud: false,
        format: "png",
        save: false,
        nametags: "all",
      });
      expect(panorama.width).toBe(320);
      expect(panorama.entities.rendered).toBeGreaterThanOrEqual(10);
      expect(panorama.entities.displayEntities).toBe(3);

      const hud = await service.captureScreenshot(undefined, {
        width: 640,
        height: 360,
        includeHud: true,
        format: "png",
        save: false,
        hud: { showMenu: false },
        nametags: "vanilla",
      });
      expect(hud.hud.surfaces).toEqual(
        expect.arrayContaining(["hotbar", "statusBars", "scoreboard", "bossBars", "crosshair"]),
      );
    } finally {
      await service.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  test("supports every registered 1.21.4 entity type plus unknown entities without throwing", async () => {
    const root = makeTempDir("bot-all-entities");
    const fixture = createFakeMineflayerBot({ withExtraEntities: false });
    const bot: any = fixture.bot;
    const registry = bot.registry;
    const names = [
      ...new Set<string>(
        (registry.entitiesArray as Array<{ name: string }>).map((entry) => entry.name),
      ),
    ];
    expect(names.length).toBeGreaterThan(140);
    names.forEach((name, index) => {
      const definition = registry.entitiesByName[name];
      const column = index % 12;
      const row = Math.floor(index / 12);
      bot.entities[2000 + index] = makeEntity(
        bot,
        2000 + index,
        name,
        4 + column * 0.8,
        64 + row * 0.15,
        5.5 + (row % 3) * 0.5,
        {
          type: definition?.type ?? "other",
          width: definition?.width ?? 0,
          height: definition?.height ?? 0,
          ...(name === "player" ? { username: "OtherPlayer" } : {}),
        },
      );
    });
    const service = new BotService({
      dataDir: join(root, "data"),
      downloadsDir: join(root, "downloads"),
      now: () => 1_800_000_000_000,
      getAccounts: () => [],
      getSelectedAccountId: () => null,
      getPreferredVersion: () => "1.21.4",
      botFactory: () => {
        setTimeout(() => {
          fixture.bot.emit("login");
          fixture.bot.emit("spawn");
        }, 5);
        return fixture.bot;
      },
    });
    try {
      const launched = await service.launchBot(
        { host: "127.0.0.1", port: 25565, username: "ProbeBot", version: "1.21.4" },
        { waitForSpawn: true, spawnTimeoutMs: 5000 },
      );
      expect(launched.info.state).toBe("ready");
      const shot = await service.captureScreenshot(undefined, {
        width: 320,
        height: 180,
        includeHud: false,
        format: "png",
        save: false,
        nametags: "off",
      });
      // marker and interaction are intentionally invisible, every other registry type renders.
      expect(shot.entities.rendered).toBe(names.length - 2);
      expect(shot.entities.displayEntities).toBe(3);
      expect(shot.entities.physicsEntities).toBeGreaterThanOrEqual(25);

      bot.entities[9999] = makeEntity(bot, 9999, "unknown", 8.5, 64, 7.5, {
        width: 0.6,
        height: 1.8,
      });
      const withUnknown = await service.captureScreenshot(undefined, {
        width: 320,
        height: 180,
        includeHud: false,
        format: "png",
        save: false,
        nametags: "off",
      });
      expect(withUnknown.entities.rendered).toBe(names.length - 1);
      expect(withUnknown.image.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    } finally {
      await service.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);
});
