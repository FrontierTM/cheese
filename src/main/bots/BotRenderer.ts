import {
  exportFileTimestamp,
  readExportDirectoryField,
  safeExportFilePart,
} from "@shared/contracts/exports";
import { resolveExportDirectory, writeUniqueFile } from "@/main/app/capture/exportFiles";
import { toPoint, withoutEntities } from "./botState";
import {
  BOT_DEFAULT_VIEW_DISTANCE,
  BOT_MAX_VIEW_DISTANCE,
  BOT_MIN_VIEW_DISTANCE,
  BOT_PANORAMA_MAX_FACES,
  BOT_RENDERER_VERSION,
  BOT_SCREENSHOT_MAX_HEIGHT,
  BOT_SCREENSHOT_MAX_WIDTH,
  BOT_SCREENSHOT_MIN_HEIGHT,
  BOT_SCREENSHOT_MIN_WIDTH,
} from "./constants";
import { renderBotEntities } from "./entities/BotEntityRenderer";
import type { UpstreamRenderAssets } from "./entities/blockModels";
import { clamp } from "./entities/geometry";
import { getRendererInternals } from "./entities/internals";
import { DISPLAY_ENTITY_NAMES, PHYSICS_ENTITY_NAMES } from "./entities/metadata";
import { BotError } from "./errors";
import { renderBotHud } from "./hud/HudRenderer";
import { ItemIconResolver } from "./hud/itemIcons";
import { resolveRenderAssets } from "./renderAssets";
import type {
  BotHudState,
  BotRenderSummary,
  EntityRenderInfo,
  HudRenderOptions,
  InstallAssetsResult,
  MineflayerBot,
  NametagMode,
  PanoramaInput,
  PanoramaResult,
  RenderAssetsStatus,
  RenderFormat,
  RenderInfo,
  ScreenshotInput,
  ScreenshotResult,
} from "./types";

type RenderModule = typeof import("mineflayer-headless-render");
type FrameType = import("mineflayer-headless-render").Frame;
type PovRendererInstance = InstanceType<RenderModule["PovRenderer"]>;

export interface RenderSessionData {
  username: string;
  bot: MineflayerBot;
  hud: BotHudState;
  warnings?: string[];
  source?: "bot" | "session";
}

export interface BotRendererOptions {
  dataDir: string;
  downloadsDir: string;
  now: () => number;
  bedrockSamplesPath?: string | null;
}

interface CachedRenderer {
  renderer: PovRendererInstance;
  viewDistance: number;
  bot: MineflayerBot;
}

interface WorldFrameResult {
  mod: RenderModule;
  frame: FrameType;
  timing: Record<string, number>;
  entities: EntityRenderInfo;
  warnings: string[];
}

function emptyEntityInfo(): EntityRenderInfo {
  return {
    included: true,
    reason: null,
    rendered: 0,
    nametags: 0,
    displayEntities: 0,
    physicsEntities: 0,
    proxies: 0,
    textDisplays: 0,
  };
}

function mergeEntityInfo(target: EntityRenderInfo, source: EntityRenderInfo): void {
  target.included = target.included && source.included;
  target.reason = target.reason ?? source.reason;
  target.rendered = Math.max(target.rendered, source.rendered);
  target.nametags = Math.max(target.nametags, source.nametags);
  target.displayEntities = Math.max(target.displayEntities, source.displayEntities);
  target.physicsEntities = Math.max(target.physicsEntities, source.physicsEntities);
  target.proxies = Math.max(target.proxies, source.proxies);
  target.textDisplays = Math.max(target.textDisplays, source.textDisplays);
}

function resolveViewDistance(value: number | undefined): number {
  return clamp(
    Math.round(value || BOT_DEFAULT_VIEW_DISTANCE),
    BOT_MIN_VIEW_DISTANCE,
    BOT_MAX_VIEW_DISTANCE,
  );
}

function radiansToDegrees(radians: number): number {
  return Math.round(((radians * 180) / Math.PI) * 100) / 100;
}

function finiteAngle(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function hudOptionsFor(
  data: RenderSessionData,
  input: Pick<ScreenshotInput, "hud">,
  yaw: number,
  pitch: number,
): HudRenderOptions {
  return {
    ...input.hud,
    ...(input.hud?.debugLines === undefined && input.hud?.showDebug
      ? { debugLines: defaultDebugLines(data, yaw, pitch) }
      : {}),
  };
}

async function loadRenderModule(): Promise<RenderModule> {
  const imported = await import("mineflayer-headless-render");
  const withDefault = imported as unknown as { default?: RenderModule };
  return withDefault.default ?? (imported as unknown as RenderModule);
}

function collectWarnings(...groups: Array<string[] | undefined>): string[] {
  return [...new Set(groups.flatMap((group) => group ?? []))];
}

function countOtherEntities(bot: MineflayerBot): number {
  const entities = bot.entities;
  if (!entities || typeof entities !== "object") return 0;
  let count = 0;
  for (const entity of Object.values(entities)) {
    if (!entity || typeof entity !== "object") continue;
    if (entity === bot.entity) continue;
    if (bot.entity?.id !== undefined && (entity as { id?: unknown }).id === bot.entity.id) continue;
    count += 1;
  }
  return count;
}

function validateDimensions(width: number, height: number): { width: number; height: number } {
  return {
    width: clamp(Math.round(width), BOT_SCREENSHOT_MIN_WIDTH, BOT_SCREENSHOT_MAX_WIDTH),
    height: clamp(Math.round(height), BOT_SCREENSHOT_MIN_HEIGHT, BOT_SCREENSHOT_MAX_HEIGHT),
  };
}

function defaultDebugLines(data: RenderSessionData, yaw: number, pitch: number): string[] {
  const hud = data.hud;
  const pos = toPoint(data.bot.entity?.position);
  const source = data.source === "session" ? "Cheese session" : "Cheese bot";
  const lines = [
    `${source} | ${data.username} | MC ${hud.world.version ?? "?"}`,
    `XYZ ${pos ? `${pos.x.toFixed(1)} / ${pos.y.toFixed(1)} / ${pos.z.toFixed(1)}` : "n/a"} | ${hud.world.dimension ?? "unknown"} | ${hud.world.gameMode ?? "?"}`,
    `Yaw ${((yaw * 180) / Math.PI).toFixed(1)}  Pitch ${((pitch * 180) / Math.PI).toFixed(1)} | T ${hud.world.timeOfDay ?? "?"}`,
    `Entities ${countOtherEntities(data.bot)} | HP ${hud.health}/${hud.maxHealth} | Food ${hud.food}/20`,
  ];
  return [...lines, ...(hud.world.isRaining ? ["Weather: rain"] : [])];
}

export class BotRenderer {
  readonly icons = new ItemIconResolver();
  private configuredAssetsPath: string | null = null;
  private cachedRenderer: CachedRenderer | null = null;
  private readonly now: () => number;

  constructor(private readonly options: BotRendererOptions) {
    this.now = options.now;
  }

  assetsStatus(): RenderAssetsStatus {
    return resolveRenderAssets(this.options.dataDir, this.options.bedrockSamplesPath);
  }

  getSummary(): BotRenderSummary {
    const assets = this.assetsStatus();
    const warnings: string[] = [];
    if (!assets.ready) warnings.push(assets.hint);
    return {
      engine: "raster",
      assetsReady: assets.ready,
      assetsPath: assets.path,
      assetsSource: assets.source,
      entitiesIncluded: true,
      warnings,
    };
  }

  getRenderInfo(supportedBotVersions: string[], defaultBotVersion: string): RenderInfo {
    const assets = this.assetsStatus();
    return {
      engine: {
        id: "raster",
        library: "mineflayer-headless-render",
        description:
          "Packet-derived software rasterizer for Mineflayer's prismarine world (terrain, block entities, every registered entity type) with no GPU, WebGL, or native canvas dependency.",
        packetDerived: true,
        requiresMinecraftClient: false,
        requiresNativeCanvas: false,
        capabilities: [
          "first-person and orbit-style camera angles",
          "chunk-cached section meshing (PovRenderer)",
          "Java block and item textures from minecraft-assets",
          "Bedrock living/vehicle models when bedrock-samples is installed, with simplified proxies otherwise",
          "serverside display entities: block_display, item_display, and text_display (ARGB background, opacity, alignment, shadow, see-through, billboard/view range/transformation)",
          "falling_block and primed TNT rendered with their real block models, plus all projectile/physics entities (arrows, tridents, fireballs, orbs, items, end crystals, fangs, clouds, lightning, etc.)",
          "physics-driven poses: velocity-aligned arrows/tridents, spinning dropped blocks, bobbing items/orbs, TNT fuse swell/flash",
          "entity nametags: players, custom names, and an all-entities mode, with occlusion, sneaking/custom-name visibility rules and MOTD colors",
          "blended water/glass pass, day/night sky and block light",
          "2–8 face horizontal panorama strip from the same world state",
          "PNG and JPEG output returned directly as MCP image content",
        ],
        limitations: [
          "humanoid/mob Bedrock models are static bind poses (no walk/attack animations)",
          "display interpolation between old/new metadata is not animated; the latest packet values are rendered",
          "display rotations are approximated for item sprites; block displays apply full quaternion + scale + translation transforms",
          "uses the Java 1.21.4 block and item asset set for every bot version",
          "software rendering is synchronous and best for occasional snapshots, not video",
          "without bedrock-samples, players/mobs render as simplified proxy bodies while all custom entity renderers, nametags, and HUD still work",
        ],
      },
      entities: {
        customRenderers: [
          "block_display",
          "item_display",
          "text_display",
          "falling_block",
          "tnt",
          "item",
          "experience_orb",
          "arrow",
          "spectral_arrow",
          "trident",
          "snowball/egg/ender_pearl/experience_bottle/potion/eye_of_ender/firework_rocket/wind_charge",
          "fireball/small_fireball/dragon_fireball/wither_skull/shulker_bullet/llama_spit",
          "evoker_fangs/end_crystal/area_effect_cloud/lightning_bolt/fishing_bobber",
          "boats/chest_boats/rafts/minecarts",
          "item_frame/glow_item_frame/painting/leash_knot",
        ],
        nametags: true,
        displayEntities: [...DISPLAY_ENTITY_NAMES],
        physicsEntities: [...PHYSICS_ENTITY_NAMES],
        proxyFallback:
          "Every entity in bot.entities renders with either a Bedrock model, a dedicated packet renderer, or a visible proxy box; unsupported/newer entity types fall back to a colored proxy.",
      },
      hud: {
        library: "cheese-pixel-hud",
        features: [
          "crosshair",
          "hotbar (9 slots, selection, item sprites, counts, durability, enchant marker)",
          "health, absorption, armor, hunger, air bubbles, experience bar and level",
          "boss bars (title, health, color, dividers)",
          "scoreboard sidebar and list/below-name state",
          "chat history with MOTD colors and wrapping",
          "action bar and title/subtitle",
          "tab list (header, footer, players, ping colors)",
          "open container/inventory menus with every slot, counts and durability",
          "1.21.6+ dialog screens (title, body, inputs, action buttons)",
          "vanilla bitmap fonts (ascii/accented/nonlatin) with Unifont BMP fallback, rich colors, hex gradients, styles, and shadow colors",
          "potion effects and optional debug readout",
        ],
      },
      assets,
      supportedBotVersions,
      defaultBotVersion,
      rendererAssetVersion: BOT_RENDERER_VERSION,
    };
  }

  async installAssets(): Promise<InstallAssetsResult> {
    const { installBedrockAssets, bedrockSamplesDirectory } = await import("./renderAssets");
    const destination =
      this.options.bedrockSamplesPath ?? bedrockSamplesDirectory(this.options.dataDir);
    const result = await installBedrockAssets(destination);
    if (this.configuredAssetsPath !== result.path) {
      await this.applyAssetsConfiguration(result.path);
    }
    return result;
  }

  private async loadModuleAndAssets(): Promise<{
    mod: RenderModule;
    assets: RenderAssetsStatus;
  }> {
    const mod = await loadRenderModule();
    const assets = this.assetsStatus();
    if (this.configuredAssetsPath !== assets.path) {
      await this.applyAssetsConfiguration(assets.path, mod);
    }
    return { mod, assets };
  }

  private async applyAssetsConfiguration(
    path: string,
    existingModule?: RenderModule,
  ): Promise<void> {
    const mod = existingModule ?? (await loadRenderModule());
    try {
      mod.configure({ bedrockPath: path });
    } catch {
      // configure only records the path; a missing pack is handled per capture.
    }
    this.configuredAssetsPath = path;
  }

  private getRenderer(
    data: RenderSessionData,
    viewDistance: number,
    mod: RenderModule,
  ): PovRendererInstance {
    const cached = this.cachedRenderer;
    if (cached && cached.viewDistance === viewDistance && cached.bot === data.bot) {
      return cached.renderer;
    }
    this.releaseBot();
    const renderer = new mod.PovRenderer({ viewDistance });
    renderer.attach(data.bot as unknown as Parameters<PovRendererInstance["attach"]>[0], {
      prewarm: false,
    });
    this.cachedRenderer = { renderer, viewDistance, bot: data.bot };
    return renderer;
  }

  releaseBot(): void {
    const cached = this.cachedRenderer;
    if (!cached) return;
    try {
      cached.renderer.detach();
    } catch {
      // Detach is best-effort during disconnect/cleanup.
    }
    this.cachedRenderer = null;
  }

  private async renderWorldFrame(
    data: RenderSessionData,
    options: {
      width: number;
      height: number;
      viewDistance: number;
      yaw?: number;
      pitch?: number;
      fov?: number;
      nametags?: NametagMode;
    },
  ): Promise<WorldFrameResult> {
    const { mod, assets } = await this.loadModuleAndAssets();
    const renderer = this.getRenderer(data, options.viewDistance, mod);
    const warnings: string[] = [];
    const timing: Record<string, number> = {};
    const yaw = finiteAngle(options.yaw ?? Number(data.bot.entity?.yaw ?? 0));
    const pitch = finiteAngle(options.pitch ?? Number(data.bot.entity?.pitch ?? 0));
    const fov = options.fov !== undefined && Number.isFinite(options.fov) ? options.fov : 70;
    const captureOptions: Record<string, unknown> = {
      width: options.width,
      height: options.height,
      viewDistance: options.viewDistance,
      assetsVersion: BOT_RENDERER_VERSION,
      yaw,
      pitch,
      fov,
      timing,
    };
    const rendererWithBot = renderer as unknown as { bot: unknown };
    const originalBot = rendererWithBot.bot;

    const attempt = (target: MineflayerBot): FrameType => {
      rendererWithBot.bot = target;
      try {
        return renderer.render(captureOptions as Parameters<PovRendererInstance["render"]>[0]);
      } finally {
        rendererWithBot.bot = originalBot;
      }
    };

    let frame: FrameType;
    try {
      frame = attempt(withoutEntities(data.bot));
    } catch (error) {
      throw this.renderError(error);
    }

    const internals = getRendererInternals();
    const vp = internals.camera.getCameraVP(data.bot, options.width, options.height, {
      yaw,
      pitch,
      fov,
    });
    const renderAssets = mod.getAssets(
      data.bot.version || BOT_RENDERER_VERSION,
      BOT_RENDERER_VERSION,
    ) as unknown as UpstreamRenderAssets;
    const entityStart = performance.now();
    let entityResult: ReturnType<typeof renderBotEntities>;
    try {
      entityResult = renderBotEntities({
        bot: data.bot,
        frame: frame as unknown as Parameters<typeof renderBotEntities>[0]["frame"],
        vp,
        assets: renderAssets,
        internals,
        version: data.bot.version || BOT_RENDERER_VERSION,
        rendererVersion: BOT_RENDERER_VERSION,
        bedrockReady: assets.ready,
        includeSelf: false,
        nametags: options.nametags ?? "vanilla",
        fov,
        now: this.now(),
        icons: this.icons,
      });
    } catch (error) {
      throw this.renderError(error);
    }
    timing.entities = performance.now() - entityStart;

    if (!assets.ready) warnings.push(assets.hint);
    const entities: EntityRenderInfo = {
      included: true,
      reason: assets.ready
        ? entityResult.proxies > 0
          ? "proxy_fallback"
          : null
        : "asset_pack_missing",
      rendered: entityResult.rendered,
      nametags: entityResult.nametags,
      displayEntities: entityResult.displayEntities,
      physicsEntities: entityResult.physicsEntities,
      proxies: entityResult.proxies,
      textDisplays: entityResult.textDisplays,
    };
    return {
      mod,
      frame,
      timing,
      entities,
      warnings,
    };
  }

  private renderError(error: unknown): BotError {
    if (error instanceof BotError) return error;
    return new BotError(
      "render_failed",
      "Could not render the game view",
      error instanceof Error ? error.message : String(error),
      "Wait until the session has spawned and chunks around it have loaded, then try a smaller view distance.",
    );
  }

  private resolveSavedDirectory(directory: string | undefined): string {
    const parsed = readExportDirectoryField(directory);
    if (!parsed.ok) {
      throw new BotError("invalid_export_location", "Could not save image", parsed.message);
    }
    const resolved = resolveExportDirectory(this.options.downloadsDir, parsed.directory);
    if (!resolved.ok) {
      throw new BotError("invalid_export_location", "Could not save image", resolved.message);
    }
    return resolved.target.directory;
  }

  private async encodeAndSave(
    mod: RenderModule,
    frame: FrameType,
    format: RenderFormat,
    quality: number | undefined,
    save: boolean,
    directory: string | undefined,
    username: string,
    kind: "screenshot" | "panorama",
    source: "bot" | "session",
  ): Promise<{ image: Buffer; savedTo: string | null }> {
    const image = format === "jpeg" ? mod.frameToJpeg(frame, quality ?? 90) : mod.frameToPng(frame);
    let savedTo: string | null = null;
    if (save) {
      const targetDirectory = this.resolveSavedDirectory(directory);
      const baseName = `${source}-${kind}-${safeExportFilePart(username, source)}-${exportFileTimestamp(this.now())}`;
      const written = await writeUniqueFile(
        targetDirectory,
        baseName,
        format === "jpeg" ? "jpg" : "png",
        image,
      );
      if (!written) {
        throw new BotError(
          "export_failed",
          "Could not save image",
          "Too many images with this timestamp already exist.",
          "Try again in a second or choose another folder.",
        );
      }
      savedTo = written.path;
    }
    return { image, savedTo };
  }

  async renderScreenshot(
    data: RenderSessionData,
    input: ScreenshotInput,
  ): Promise<ScreenshotResult> {
    const { width, height } = validateDimensions(input.width, input.height);
    const viewDistance = resolveViewDistance(input.viewDistance);
    const world = await this.renderWorldFrame(data, {
      width,
      height,
      viewDistance,
      yaw: input.yawRadians,
      pitch: input.pitchRadians,
      fov: input.fov,
      nametags: input.nametags ?? "vanilla",
    });
    const yaw = finiteAngle(input.yawRadians ?? Number(data.bot.entity?.yaw ?? 0));
    const pitch = finiteAngle(input.pitchRadians ?? Number(data.bot.entity?.pitch ?? 0));
    let surfaces: string[] = [];
    if (input.includeHud) {
      surfaces = renderBotHud(
        world.frame,
        data.hud,
        hudOptionsFor(data, input, yaw, pitch),
        this.icons,
      ).surfaces;
    }
    const { image, savedTo } = await this.encodeAndSave(
      world.mod,
      world.frame,
      input.format,
      input.quality,
      input.save,
      input.directory,
      data.username,
      "screenshot",
      data.source ?? "bot",
    );
    const position = toPoint(data.bot.entity?.position);
    return {
      source: data.source ?? "bot",
      username: data.username,
      image,
      mimeType: input.format === "jpeg" ? "image/jpeg" : "image/png",
      format: input.format,
      width,
      height,
      bytes: image.length,
      capturedAt: this.now(),
      viewDistance,
      position,
      rotation: {
        yawDegrees: radiansToDegrees(yaw),
        pitchDegrees: radiansToDegrees(pitch),
      },
      hud: { enabled: input.includeHud, surfaces },
      entities: world.entities,
      savedTo,
      warnings: collectWarnings(data.warnings, world.warnings),
    };
  }

  async renderPanorama(data: RenderSessionData, input: PanoramaInput): Promise<PanoramaResult> {
    const { width: faceWidth, height: faceHeight } = validateDimensions(input.width, input.height);
    const faces = clamp(Math.round(input.faces ?? 4), 2, BOT_PANORAMA_MAX_FACES);
    const viewDistance = resolveViewDistance(input.viewDistance);
    const outputWidth = faceWidth * faces;
    const outputHeight = faceHeight;
    const composite = {
      width: outputWidth,
      height: outputHeight,
      data: new Uint8ClampedArray(outputWidth * outputHeight * 4),
      zbuffer: new Float32Array(outputWidth * outputHeight),
    } as FrameType;
    let warnings: string[] = [...(data.warnings ?? [])];
    const entities = emptyEntityInfo();
    let surfaces: string[] = [];
    let mod: RenderModule | null = null;
    const startYaw = finiteAngle(input.startYawRadians ?? 0);
    const pitch = finiteAngle(input.pitchRadians ?? Number(data.bot.entity?.pitch ?? 0));
    for (let face = 0; face < faces; face += 1) {
      const yaw = startYaw + (face * Math.PI * 2) / faces;
      const world = await this.renderWorldFrame(data, {
        width: faceWidth,
        height: faceHeight,
        viewDistance,
        yaw,
        pitch: input.pitchRadians,
        fov: input.fov,
        nametags: input.nametags ?? "vanilla",
      });
      mod = world.mod;
      mergeEntityInfo(entities, world.entities);
      warnings = collectWarnings(warnings, world.warnings);
      if (input.includeHud) {
        surfaces = renderBotHud(
          world.frame,
          data.hud,
          hudOptionsFor(data, input, yaw, pitch),
          this.icons,
        ).surfaces;
      }
      for (let row = 0; row < faceHeight; row += 1) {
        const sourceStart = row * faceWidth * 4;
        const targetStart = (row * outputWidth + face * faceWidth) * 4;
        composite.data.set(
          world.frame.data.subarray(sourceStart, sourceStart + faceWidth * 4),
          targetStart,
        );
      }
    }
    if (!mod) {
      throw new BotError(
        "render_failed",
        "Could not render the game view",
        "No panorama faces were rendered.",
      );
    }
    const { image, savedTo } = await this.encodeAndSave(
      mod,
      composite,
      input.format,
      input.quality,
      input.save,
      input.directory,
      data.username,
      "panorama",
      data.source ?? "bot",
    );
    const position = toPoint(data.bot.entity?.position);
    return {
      source: data.source ?? "bot",
      username: data.username,
      image,
      mimeType: input.format === "jpeg" ? "image/jpeg" : "image/png",
      format: input.format,
      width: outputWidth,
      height: outputHeight,
      faceWidth,
      faceHeight,
      faces,
      bytes: image.length,
      capturedAt: this.now(),
      viewDistance,
      position,
      rotation: {
        yawDegrees: radiansToDegrees(startYaw),
        pitchDegrees: radiansToDegrees(pitch),
      },
      hud: { enabled: input.includeHud, surfaces },
      entities,
      savedTo,
      warnings,
    };
  }
}
