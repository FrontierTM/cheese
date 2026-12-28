import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { BotService } from "@/main/bots/BotService";
import { BotError } from "@/main/bots/errors";
import {
  hasBedrockAssets,
  installBedrockAssets,
  resolveRenderAssets,
} from "@/main/bots/renderAssets";
import {
  createFakeMineflayerBot,
  emitSampleHudEvents,
  type FakeBotFixture,
} from "../support/botFixtures";

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `cheese-${prefix}-`));
}

function makeAssetFixture(root: string): string {
  const assets = join(root, "bedrock-samples");
  mkdirSync(join(assets, "resource_pack", "models"), { recursive: true });
  mkdirSync(join(assets, "resource_pack", "entity"), { recursive: true });
  return assets;
}

async function launchFixture(options: {
  root: string;
  withExtraEntities?: boolean;
  bedrockSamplesPath?: string | null;
}) {
  const fixtureRef: { current: FakeBotFixture | null } = { current: null };
  const service = new BotService({
    dataDir: join(options.root, "data"),
    downloadsDir: join(options.root, "downloads"),
    now: () => 1_800_000_000_000,
    getAccounts: () => [],
    getSelectedAccountId: () => null,
    getPreferredVersion: () => "1.21.4",
    botFactory: () => {
      const fixture = createFakeMineflayerBot({
        withExtraEntities: options.withExtraEntities ?? false,
      });
      fixtureRef.current = fixture;
      setTimeout(() => {
        fixture.bot.emit("login");
        fixture.bot.emit("spawn");
      }, 10);
      return fixture.bot;
    },
    bedrockSamplesPath: options.bedrockSamplesPath ?? null,
  });
  const launched = await service.launchBot(
    { host: "127.0.0.1", port: 25565, username: "ProbeBot", version: "1.21.4" },
    { waitForSpawn: true, spawnTimeoutMs: 5000 },
  );
  expect(launched.info.state).toBe("ready");
  const fixture = fixtureRef.current!;
  emitSampleHudEvents(fixture.bot);
  return { service, fixture };
}

function countDistinctColors(png: PNG): number {
  const colors = new Set<number>();
  for (let index = 0; index < png.data.length; index += 4 * 97) {
    const value =
      ((png.data[index] ?? 0) << 16) |
      ((png.data[index + 1] ?? 0) << 8) |
      (png.data[index + 2] ?? 0);
    colors.add(value);
    if (colors.size > 200) break;
  }
  return colors.size;
}

describe("bot render assets", () => {
  test("resolves configured/environment/data asset folders and validates checkouts", async () => {
    const root = makeTempDir("bot-assets");
    try {
      const assets = makeAssetFixture(root);
      const configured = resolveRenderAssets(join(root, "data"), assets);
      expect(configured).toMatchObject({ ready: true, source: "configured", path: assets });
      expect(configured.hint).toContain("bedrock-samples");

      const envReady = Boolean(
        process.env.BEDROCK_SAMPLES_PATH && hasBedrockAssets(process.env.BEDROCK_SAMPLES_PATH),
      );
      const missing = resolveRenderAssets(join(root, "data"), join(root, "nope"));
      if (envReady) {
        expect(missing).toMatchObject({ ready: true, source: "environment" });
      } else {
        expect(missing.ready).toBe(false);
        expect(missing.path).toBe(join(root, "nope"));
        expect(missing.source).toBe("configured");
      }

      const dataFolder = join(root, "fallback", "data");
      const copied = join(dataFolder, "bot-rendering", "bedrock-samples");
      mkdirSync(join(copied, "resource_pack", "models"), { recursive: true });
      mkdirSync(join(copied, "resource_pack", "entity"), { recursive: true });
      if (!process.env.BEDROCK_SAMPLES_PATH) {
        const fallback = resolveRenderAssets(dataFolder, join(root, "still-missing"));
        expect(fallback).toMatchObject({ ready: true, source: "data", path: copied });
      }

      const already = await installBedrockAssets(assets);
      expect(already).toMatchObject({ installed: false, alreadyPresent: true, path: assets });
      expect(already.filesChecked).toEqual(["resource_pack/models", "resource_pack/entity"]);

      const service = new BotService({
        dataDir: join(root, "service-data"),
        downloadsDir: join(root, "service-downloads"),
        getAccounts: () => [],
        getSelectedAccountId: () => null,
        getPreferredVersion: () => "1.21.4",
        bedrockSamplesPath: assets,
      });
      try {
        const viaService = await service.installRenderAssets();
        expect(viaService).toMatchObject({ installed: false, alreadyPresent: true, path: assets });
      } finally {
        await service.dispose();
      }

      const occupied = join(root, "occupied");
      mkdirSync(occupied, { recursive: true });
      mkdirSync(join(occupied, "keep.txt"));
      let error: unknown;
      try {
        await installBedrockAssets(occupied);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(BotError);
      expect((error as BotError).code).toBe("bot_asset_install_failed");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("renders textured terrain and the packet HUD with PNG/JPEG and panorama output", async () => {
    const root = makeTempDir("bot-render");
    try {
      const { service } = await launchFixture({ root });
      try {
        const info = await service.getRenderInfo();
        expect(info.engine).toMatchObject({ id: "raster", library: "mineflayer-headless-render" });
        expect(info.defaultBotVersion).toBe("1.21.4");
        expect(info.hud.features).toEqual(
          expect.arrayContaining([
            "crosshair",
            "hotbar (9 slots, selection, item sprites, counts, durability, enchant marker)",
            "boss bars (title, health, color, dividers)",
            "scoreboard sidebar and list/below-name state",
            "chat history with MOTD colors and wrapping",
            "action bar and title/subtitle",
            "tab list (header, footer, players, ping colors)",
            "open container/inventory menus with every slot, counts and durability",
          ]),
        );

        const withHud = await service.captureScreenshot(undefined, {
          width: 640,
          height: 360,
          includeHud: true,
          format: "png",
          save: false,
        });
        expect(withHud).toMatchObject({
          format: "png",
          mimeType: "image/png",
          width: 640,
          height: 360,
          savedTo: null,
        });
        expect(withHud.image.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
        const hudPng = PNG.sync.read(withHud.image);
        expect(hudPng.width).toBe(640);
        expect(hudPng.height).toBe(360);
        expect(countDistinctColors(hudPng)).toBeGreaterThan(20);
        expect(withHud.hud.surfaces).toEqual(
          expect.arrayContaining([
            "title",
            "bossBars",
            "scoreboard",
            "effects",
            "actionBar",
            "chat",
            "menu",
            "hotbar",
            "statusBars",
          ]),
        );
        expect(withHud.hud.surfaces).not.toContain("crosshair");
        expect(withHud.entities).toMatchObject({
          included: true,
          rendered: 0,
          nametags: 0,
          proxies: 0,
        });

        const withoutHud = await service.captureScreenshot(undefined, {
          width: 640,
          height: 360,
          includeHud: false,
          format: "png",
          save: false,
        });
        expect(withoutHud.hud).toEqual({ enabled: false, surfaces: [] });
        expect(Buffer.compare(withHud.image, withoutHud.image)).not.toBe(0);
        const worldPng = PNG.sync.read(withoutHud.image);
        expect(countDistinctColors(worldPng)).toBeGreaterThan(20);

        const smallFrame = await service.captureScreenshot(undefined, {
          width: 160,
          height: 90,
          includeHud: true,
          format: "jpeg",
          quality: 70,
          save: false,
          hud: { showMenu: false, showChat: false, showTabList: false },
        });
        expect(smallFrame.mimeType).toBe("image/jpeg");
        expect(smallFrame.image.subarray(0, 3).toString("hex")).toBe("ffd8ff");
        expect(smallFrame.hud.surfaces).not.toContain("menu");

        const panorama = await service.capturePanorama(undefined, {
          width: 160,
          height: 90,
          faces: 4,
          includeHud: false,
          format: "png",
          save: false,
        });
        expect(panorama).toMatchObject({
          width: 640,
          height: 90,
          faceWidth: 160,
          faceHeight: 90,
          faces: 4,
          mimeType: "image/png",
        });
        const panoPng = PNG.sync.read(panorama.image);
        expect(panoPng.width).toBe(640);
        expect(panoPng.height).toBe(90);
        expect(panorama.hud).toEqual({ enabled: false, surfaces: [] });
      } finally {
        await service.dispose();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  const envAssetsPath = process.env.BEDROCK_SAMPLES_PATH;
  test.skipIf(!envAssetsPath || !hasBedrockAssets(envAssetsPath))(
    "renders real Bedrock player and mob models when BEDROCK_SAMPLES_PATH is ready",
    async () => {
      const root = makeTempDir("bot-real-entities");
      try {
        const { service } = await launchFixture({ root, withExtraEntities: true });
        try {
          const info = await service.getRenderInfo();
          expect(info.assets.ready).toBe(true);
          const shot = await service.captureScreenshot(undefined, {
            width: 320,
            height: 180,
            includeHud: true,
            format: "png",
            save: false,
            hud: { showMenu: false },
          });
          expect(shot.entities).toMatchObject({
            included: true,
            reason: null,
            rendered: 2,
            nametags: 1,
            proxies: 0,
          });
          expect(shot.warnings).toEqual([]);
          const png = PNG.sync.read(shot.image);
          expect(png.width).toBe(320);
          expect(countDistinctColors(png)).toBeGreaterThan(20);
        } finally {
          await service.dispose();
        }
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );

  test("renders visible proxy bodies when entity assets are missing, and falls back to proxies when models are absent", async () => {
    const root = makeTempDir("bot-entities");
    try {
      const envAssets = resolveRenderAssets(join(root, "data"));
      if (!envAssets.ready) {
        const { service } = await launchFixture({ root, withExtraEntities: true });
        try {
          const snapshot = service.getSnapshot();
          expect(snapshot.nearbyEntities.map((entity) => entity.name)).toEqual([
            "player",
            "zombie",
          ]);
          expect(snapshot.render).toMatchObject({ assetsReady: false, entitiesIncluded: true });
          expect(snapshot.render.warnings.length).toBe(1);

          const shot = await service.captureScreenshot(undefined, {
            width: 320,
            height: 180,
            includeHud: true,
            format: "png",
            save: false,
            hud: { showMenu: false },
          });
          expect(shot.entities).toMatchObject({
            included: true,
            reason: "asset_pack_missing",
            rendered: 2,
            nametags: 1,
            proxies: 2,
          });
          expect(shot.warnings).toHaveLength(1);
          expect(shot.warnings[0]).toContain("bedrock-samples");
          const png = PNG.sync.read(shot.image);
          expect(png.width).toBe(320);
          expect(countDistinctColors(png)).toBeGreaterThan(20);
        } finally {
          await service.dispose();
        }
      }

      const assets = makeAssetFixture(join(root, "configured"));
      const { service } = await launchFixture({
        root: join(root, "ready"),
        withExtraEntities: true,
        bedrockSamplesPath: assets,
      });
      try {
        const info = await service.getRenderInfo();
        expect(info.assets).toMatchObject({ ready: true, path: assets, source: "configured" });
        const snapshot = service.getSnapshot();
        expect(snapshot.render).toMatchObject({ assetsReady: true, entitiesIncluded: true });
        expect(snapshot.render.warnings).toEqual([]);
        const shot = await service.captureScreenshot(undefined, {
          width: 320,
          height: 180,
          includeHud: false,
          format: "png",
          save: false,
        });
        expect(shot.entities).toMatchObject({
          included: true,
          reason: "proxy_fallback",
          rendered: 2,
          proxies: 2,
        });
        expect(shot.warnings).toEqual([]);
        const png = PNG.sync.read(shot.image);
        expect(png.width).toBe(320);
        expect(countDistinctColors(png)).toBeGreaterThan(20);
      } finally {
        await service.dispose();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
