import { isBotActiveState } from "@shared/contracts/bots";
import type { BotService } from "./BotService";
import { BotError } from "./errors";
import type { RenderService } from "./RenderService";
import type { SessionRenderService, SessionRenderSnapshot } from "./SessionRenderService";
import type {
  BotControlName,
  BotFollowInput,
  BotFollowResult,
  BotHudState,
  BotLookInput,
  BotNavigationSnapshot,
  BotRenderSummary,
  BotSnapshot,
  BotStopResult,
  BotWalkInput,
  BotWalkResult,
  BotWindowSnapshot,
  InstallAssetsResult,
  NearbyEntity,
  PanoramaInput,
  PanoramaResult,
  RenderInfo,
  ScreenshotInput,
  ScreenshotResult,
} from "./types";

export interface BotSessionState extends BotSnapshot {
  source: "bot";
  active: boolean;
  ready: boolean;
}

export interface ActiveProxySessionState extends SessionRenderSnapshot {
  source: "session";
  hud: BotHudState | null;
  render: BotRenderSummary;
  controls: BotControlName[];
  navigation: BotNavigationSnapshot;
  nearbyEntities: NearbyEntity[];
}

export interface InactiveSessionState extends SessionRenderSnapshot {
  source: null;
  hud: null;
  render: BotRenderSummary;
}

export type ActiveSessionState = BotSessionState | ActiveProxySessionState | InactiveSessionState;

function noActiveSessionError(): BotError {
  return new BotError(
    "session_not_active",
    "No active Minecraft session",
    "No Mineflayer bot or proxied Minecraft session is active in this Cheese window.",
    "Connect a Minecraft client through the Cheese proxy or launch a bot with launch_bot.",
  );
}

/**
 * Resolves the single active Minecraft session in a Cheese window — either the
 * launched Mineflayer bot or the proxied client session — for shared state,
 * HUD, and rendering operations exposed by MCP.
 */
export class ActiveSessionService {
  constructor(
    private readonly bots: BotService,
    private readonly sessions: SessionRenderService,
    private readonly renderer: RenderService,
  ) {}

  private resolveTarget(): "bot" | "session" | null {
    if (this.bots.hasActiveBot()) return "bot";
    if (this.sessions.hasActiveSession()) return "session";
    if (this.bots.hasSession()) return "bot";
    return null;
  }

  getState(): ActiveSessionState {
    const target = this.resolveTarget();
    if (target === "bot") return this.botState();
    if (target === "session") return this.proxySessionState();
    return {
      source: null,
      ...this.sessions.getSnapshot(),
      hud: null,
      render: this.renderer.getSummary(),
    };
  }

  async getHud(): Promise<{ hud: BotHudState }> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.getHud();
    if (target === "session") return this.sessions.requireActiveHud();
    throw noActiveSessionError();
  }

  async getRenderInfo(): Promise<RenderInfo> {
    return this.renderer.getRenderInfo();
  }

  async installRenderAssets(): Promise<InstallAssetsResult> {
    return this.renderer.installAssets();
  }

  captureScreenshot(input: ScreenshotInput): Promise<ScreenshotResult> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.captureScreenshot(input);
    if (target === "session") return this.sessions.captureScreenshot(input);
    return Promise.reject(noActiveSessionError());
  }

  capturePanorama(input: PanoramaInput): Promise<PanoramaResult> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.capturePanorama(input);
    if (target === "session") return this.sessions.capturePanorama(input);
    return Promise.reject(noActiveSessionError());
  }

  async chat(
    message: string,
    whisperTo?: string,
  ): Promise<{ message: string; whisperTo: string | null }> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.chat(message, whisperTo);
    if (target === "session") return this.sessions.chat(message, whisperTo);
    throw noActiveSessionError();
  }

  async look(input: BotLookInput): Promise<{
    rotation: {
      yawRadians: number;
      pitchRadians: number;
      yawDegrees: number;
      pitchDegrees: number;
    };
  }> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.look(input);
    if (target === "session") return { rotation: await this.sessions.look(input) };
    throw noActiveSessionError();
  }

  async setControl(
    control: string,
    state: boolean,
    durationMs?: number,
  ): Promise<{ controls: BotControlName[] }> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.setControl(control, state, durationMs);
    if (target === "session") {
      return { controls: await this.sessions.setControl(control, state, durationMs) };
    }
    throw noActiveSessionError();
  }

  async walkTo(
    input: BotWalkInput,
  ): Promise<{ username: string; position: BotSnapshot["bot"]["position"] } & BotWalkResult> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.walkTo(input);
    if (target === "session") {
      const result = await this.sessions.walkTo(input);
      return {
        username: this.sessions.getSnapshot().username ?? "Session",
        position: this.sessions.getSnapshot().position,
        ...result,
      };
    }
    throw noActiveSessionError();
  }

  async follow(
    input: BotFollowInput,
  ): Promise<{ username: string; position: BotSnapshot["bot"]["position"] } & BotFollowResult> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.follow(input);
    if (target === "session") {
      const result = await this.sessions.follow(input);
      return {
        username: this.sessions.getSnapshot().username ?? "Session",
        position: this.sessions.getSnapshot().position,
        ...result,
      };
    }
    throw noActiveSessionError();
  }

  async stopNavigation(): Promise<
    {
      controls: BotControlName[];
      position: BotSnapshot["bot"]["position"];
    } & BotStopResult
  > {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.stopNavigation();
    if (target === "session") {
      const result = await this.sessions.stopNavigation();
      return {
        controls: this.sessions.getControls(),
        position: this.sessions.getSnapshot().position,
        ...result,
      };
    }
    throw noActiveSessionError();
  }

  async clickSlot(
    slot: number,
    mouseButton: number,
    mode: number,
  ): Promise<{
    clicked: true;
    slot: number;
    mouseButton: number;
    mode: number;
    menu: BotWindowSnapshot | null;
  }> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.clickSlot(slot, mouseButton, mode);
    if (target === "session") return this.sessions.clickSlot(slot, mouseButton, mode);
    throw noActiveSessionError();
  }

  async closeWindow(): Promise<{ closed: boolean }> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.closeWindow();
    if (target === "session") return this.sessions.closeWindow();
    throw noActiveSessionError();
  }

  private botState(): BotSessionState {
    const snapshot = this.bots.getSnapshot();
    return {
      source: "bot",
      active: isBotActiveState(snapshot.bot.state),
      ready: snapshot.bot.state === "ready",
      ...snapshot,
    };
  }

  private proxySessionState(): ActiveProxySessionState {
    return {
      source: "session",
      ...this.sessions.getSnapshot(),
      hud: this.sessions.getActiveHud()?.hud ?? null,
      render: this.renderer.getSummary(),
      controls: this.sessions.getControls(),
      navigation: this.sessions.getNavigationState(),
      nearbyEntities: this.sessions.getNearbyEntities(),
    };
  }
}
