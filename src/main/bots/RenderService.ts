import { BotRenderer, type RenderSessionData } from "./BotRenderer";
import { MINECRAFT_BOT_DEFAULT_VERSION } from "./constants";
import { loadMineflayer } from "./mineflayerRuntime";
import type {
  BotRenderSummary,
  InstallAssetsResult,
  PanoramaInput,
  PanoramaResult,
  RenderInfo,
  ScreenshotInput,
  ScreenshotResult,
} from "./types";

export interface RenderServiceOptions {
  dataDir: string;
  downloadsDir: string;
  now: () => number;
  getPreferredVersion?: () => string | undefined;
  bedrockSamplesPath?: string | null;
}

/**
 * Shared software-rendering facade for bots and proxied Minecraft sessions.
 * Owns the renderer cache, render metadata/assets, and version resolution so
 * both session sources render through the exact same pipeline.
 */
export class RenderService {
  private readonly renderer: BotRenderer;
  private readonly getPreferredVersion: () => string | undefined;

  constructor(options: RenderServiceOptions) {
    this.getPreferredVersion = options.getPreferredVersion ?? (() => undefined);
    this.renderer = new BotRenderer({
      dataDir: options.dataDir,
      downloadsDir: options.downloadsDir,
      now: options.now,
      bedrockSamplesPath: options.bedrockSamplesPath ?? null,
    });
  }

  async getSupportedVersions(): Promise<string[]> {
    const mineflayer = await loadMineflayer();
    return [...mineflayer.testedVersions];
  }

  async getDefaultBotVersion(): Promise<string> {
    const supported = await this.getSupportedVersions();
    const preferred = this.getPreferredVersion();
    if (preferred && supported.includes(preferred)) return preferred;
    if (supported.includes(MINECRAFT_BOT_DEFAULT_VERSION)) return MINECRAFT_BOT_DEFAULT_VERSION;
    return supported[supported.length - 1] ?? MINECRAFT_BOT_DEFAULT_VERSION;
  }

  async getRenderInfo(): Promise<RenderInfo> {
    const supported = await this.getSupportedVersions();
    const defaultVersion = await this.getDefaultBotVersion();
    return this.renderer.getRenderInfo(supported, defaultVersion);
  }

  getSummary(): BotRenderSummary {
    return this.renderer.getSummary();
  }

  async installAssets(): Promise<InstallAssetsResult> {
    const result = await this.renderer.installAssets();
    this.renderer.releaseBot();
    return result;
  }

  releaseBot(): void {
    this.renderer.releaseBot();
  }

  renderScreenshot(data: RenderSessionData, input: ScreenshotInput): Promise<ScreenshotResult> {
    return this.renderer.renderScreenshot(data, input);
  }

  renderPanorama(data: RenderSessionData, input: PanoramaInput): Promise<PanoramaResult> {
    return this.renderer.renderPanorama(data, input);
  }
}
