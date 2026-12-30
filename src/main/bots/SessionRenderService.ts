import type {
  LocalPlayPacketDecision,
  LocalPlayPacketInput,
} from "@/main/proxy/controllers/proxySessionTypes";
import type { SessionStartInfo } from "@/main/proxy/ProxyServer";
import type { CaptureRecordInput } from "@/main/proxy/ProxySession";
import { getInvalidPacketMetadata } from "@/main/proxy/packetResilience";
import type { RenderSessionData } from "./BotRenderer";
import { collectNearbyEntities } from "./botState";
import { BOT_DEFAULT_VIEW_DISTANCE } from "./constants";
import { createDeferred, type Deferred } from "./deferred";
import { BotError } from "./errors";
import { loadMineflayer } from "./mineflayerRuntime";
import { createIdleNavigation } from "./navigationHelpers";
import { RenderService } from "./RenderService";
import { SessionController, type SessionPacketResult } from "./SessionController";
import { type ObservedSessionPacket, SessionObserver } from "./SessionObserver";
import type {
  BotControlName,
  BotFollowInput,
  BotFollowResult,
  BotHudState,
  BotLookInput,
  BotNavigationSnapshot,
  BotStopResult,
  BotWalkInput,
  BotWalkResult,
  BotWindowSnapshot,
  NearbyEntity,
  PanoramaInput,
  PanoramaResult,
  Point3,
  ScreenshotInput,
  ScreenshotResult,
} from "./types";

const MAX_PENDING_PACKETS = 4000;

export interface SessionRenderServiceOptions {
  dataDir: string;
  downloadsDir: string;
  now?: () => number;
  bedrockSamplesPath?: string | null;
  /** Shared render service; when omitted, this service creates its own. */
  renderService?: RenderService;
  /** Send a control play packet from the proxied client to the server. */
  sendServerPacket?: (name: string, data: Record<string, unknown>) => SessionPacketResult;
  /** Send a synthetic server play packet to the local Minecraft client. */
  sendClientPacket?: (name: string, data: Record<string, unknown>) => SessionPacketResult;
  /** Send chat/command text as the proxied client. */
  sendChat?: (text: string) => SessionPacketResult;
}

export interface SessionRenderSnapshot {
  active: boolean;
  username: string | null;
  version: string | null;
  host: string | null;
  port: number | null;
  startedAt: number | null;
  ready: boolean;
  position: Point3 | null;
  dimension: string | null;
  health: number | null;
  food: number | null;
  error: string | null;
  warnings: string[];
}

interface ActiveRenderSession {
  username: string;
  version: string;
  host: string;
  port: number;
  startedAt: number;
  observer: SessionObserver | null;
  controller: SessionController | null;
  pending: ObservedSessionPacket[];
  error: string | null;
  ended: boolean;
  initialized: Deferred;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sessionNotActiveError(): BotError {
  return new BotError(
    "session_not_active",
    "No active Minecraft session",
    "No Minecraft session is connected through the Cheese proxy in this window.",
    "Start listening and join from Minecraft, or launch a Mineflayer bot instead.",
  );
}

function sessionRenderUnavailableError(version: string, failure: string): BotError {
  return new BotError(
    "session_render_unavailable",
    "Session rendering is unavailable",
    `Cheese cannot render this session: ${failure}`,
    "Session rendering uses Mineflayer's supported Java versions. Use a supported version or launch a Mineflayer bot.",
    { version },
  );
}

function sessionNotReadyError(title: string, message: string, hint: string): BotError {
  return new BotError("session_not_ready", title, message, hint);
}

function emptySnapshot(): SessionRenderSnapshot {
  return {
    active: false,
    username: null,
    version: null,
    host: null,
    port: null,
    startedAt: null,
    ready: false,
    position: null,
    dimension: null,
    health: null,
    food: null,
    error: null,
    warnings: [],
  };
}

/**
 * Maintains a packet-fed Mineflayer observer for the active proxied session and
 * renders its world/HUD through the same software renderer as bot screenshots.
 */
export class SessionRenderService {
  private readonly renderer: RenderService;
  private readonly now: () => number;
  private session: ActiveRenderSession | null = null;

  constructor(private readonly options: SessionRenderServiceOptions) {
    this.now = options.now ?? (() => Date.now());
    this.renderer =
      options.renderService ??
      new RenderService({
        dataDir: options.dataDir,
        downloadsDir: options.downloadsDir,
        now: this.now,
        bedrockSamplesPath: options.bedrockSamplesPath ?? null,
      });
    // Warm the Mineflayer module so the observer can be created immediately on
    // the first proxied session.
    void loadMineflayer().catch(() => undefined);
  }

  sessionStarted(session: SessionStartInfo): void {
    this.endSession();
    const initialized = createDeferred();
    const active: ActiveRenderSession = {
      username: session.username || "Session",
      version: session.version,
      host: session.targetHost,
      port: session.targetPort,
      startedAt: this.now(),
      observer: null,
      controller: null,
      pending: [],
      error: null,
      ended: false,
      initialized,
    };
    this.session = active;
    void this.initializeObserver(active).finally(initialized.resolve);
  }

  sessionEnded(): void {
    this.endSession();
  }

  observePacket(record: CaptureRecordInput): void {
    const active = this.session;
    if (!active || active.ended) return;
    if (record.state !== "login" && record.state !== "configuration" && record.state !== "play") {
      return;
    }
    if (record.direction === "outgoing" && record.state !== "play") return;
    if (record.validity || getInvalidPacketMetadata(record.data)) return;
    const packet: ObservedSessionPacket = {
      direction: record.direction,
      state: record.state,
      name: record.name,
      data: record.data,
    };
    if (active.observer) {
      try {
        active.observer.observe(packet);
        active.controller?.observePacket(packet);
      } catch {
        // Observation must never break packet forwarding.
      }
      return;
    }
    if (!active.error && active.pending.length < MAX_PENDING_PACKETS) {
      active.pending.push(packet);
    }
  }

  /** Filter a local client play packet before the proxy relays it upstream. */
  filterClientPlayPacket(input: LocalPlayPacketInput): LocalPlayPacketDecision {
    const controller = this.session?.controller;
    if (!controller) return { action: "allow" };
    try {
      return controller.filterClientPlayPacket(input);
    } catch {
      return { action: "allow" };
    }
  }

  hasActiveSession(): boolean {
    return this.session !== null;
  }

  /** Wait until the current session's observer has been created and injected. */
  async waitForInitialization(): Promise<void> {
    const active = this.session;
    if (active) await active.initialized.promise;
  }

  getSnapshot(): SessionRenderSnapshot {
    const active = this.session;
    if (!active) return emptySnapshot();
    const observer = active.observer;
    return {
      active: true,
      username: observer?.username || active.username,
      version: active.version,
      host: active.host,
      port: active.port,
      startedAt: active.startedAt,
      ready: observer?.isReady === true,
      position: observer?.position ?? null,
      dimension: observer?.dimension ?? null,
      health: observer?.health ?? null,
      food: observer?.food ?? null,
      error: active.error ?? observer?.fatalError ?? null,
      warnings: this.collectWarnings(observer),
    };
  }

  /** Structured HUD state for the active session, or null when it is not ready. */
  getActiveHud(): { hud: BotHudState } | null {
    const observer = this.session?.observer;
    if (!observer?.isReady) return null;
    return { hud: observer.getHudState() };
  }

  /** Structured HUD state for MCP tools, throwing when no ready session exists. */
  async requireActiveHud(): Promise<{ hud: BotHudState }> {
    await this.waitForInitialization();
    const active = this.requireActiveSession();
    this.assertObserverAvailable(active);
    const hud = this.getActiveHud();
    if (!hud) {
      throw sessionNotReadyError(
        "Session HUD is not ready",
        "The proxied session is still connecting or logging in.",
        "Wait until the Minecraft client is in the world, then try again.",
      );
    }
    return hud;
  }

  async captureScreenshot(input: ScreenshotInput): Promise<ScreenshotResult> {
    const data = await this.prepareRender("render a screenshot");
    const result = await this.renderer.renderScreenshot(data, {
      ...input,
      viewDistance: input.viewDistance ?? BOT_DEFAULT_VIEW_DISTANCE,
    });
    return { ...result, source: "session" };
  }

  async capturePanorama(input: PanoramaInput): Promise<PanoramaResult> {
    const data = await this.prepareRender("render a panorama");
    const result = await this.renderer.renderPanorama(data, {
      ...input,
      viewDistance: input.viewDistance ?? BOT_DEFAULT_VIEW_DISTANCE,
    });
    return { ...result, source: "session" };
  }

  async chat(
    message: string,
    whisperTo?: string,
  ): Promise<{ message: string; whisperTo: string | null }> {
    const controller = await this.requireController("send chat");
    return controller.chat(message, whisperTo);
  }

  async look(input: BotLookInput): Promise<{
    yawRadians: number;
    pitchRadians: number;
    yawDegrees: number;
    pitchDegrees: number;
  }> {
    const controller = await this.requireController("look around");
    return controller.look(input);
  }

  async setControl(
    control: string,
    state: boolean,
    durationMs?: number,
  ): Promise<BotControlName[]> {
    const controller = await this.requireController("move");
    return controller.setControl(control, state, durationMs);
  }

  async walkTo(input: BotWalkInput): Promise<BotWalkResult> {
    const controller = await this.requireController("walk");
    return controller.walkTo(input);
  }

  async follow(input: BotFollowInput): Promise<BotFollowResult> {
    const controller = await this.requireController("follow a target");
    return controller.follow(input);
  }

  async stopNavigation(): Promise<BotStopResult> {
    const controller = await this.requireController("stop navigation");
    return controller.stopNavigation();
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
    const controller = await this.requireController("click a slot");
    return controller.clickSlot(slot, mouseButton, mode);
  }

  async closeWindow(): Promise<{ closed: boolean }> {
    const controller = await this.requireController("close a window");
    return controller.closeWindow();
  }

  getControls(): BotControlName[] {
    return this.session?.controller?.getControls() ?? [];
  }

  getNavigationState(): BotNavigationSnapshot {
    const controller = this.session?.controller;
    if (controller) return controller.getNavigationState();
    return createIdleNavigation();
  }

  getNearbyEntities(): NearbyEntity[] {
    const observer = this.session?.observer;
    if (!observer?.isReady || !observer.bot) return [];
    return collectNearbyEntities(observer.bot);
  }

  dispose(): void {
    this.endSession();
  }

  private async initializeObserver(active: ActiveRenderSession): Promise<void> {
    try {
      const mineflayer = await loadMineflayer();
      if (this.session !== active || active.ended) return;
      const observer = new SessionObserver({
        version: active.version,
        username: active.username,
        now: this.now,
        mineflayer,
      });
      if (this.session !== active || active.ended) {
        observer.dispose();
        return;
      }
      active.observer = observer;
      active.error = observer.fatalError;
      if (active.error) {
        active.pending.length = 0;
        observer.dispose();
        active.observer = null;
        return;
      }
      try {
        active.controller = new SessionController({
          observer,
          version: observer.version,
          now: this.now,
          sendServerPacket:
            this.options.sendServerPacket ??
            (() => ({ ok: false, reason: "Session control is unavailable." })),
          sendClientPacket:
            this.options.sendClientPacket ??
            (() => ({ ok: false, reason: "Session control is unavailable." })),
          sendChat:
            this.options.sendChat ??
            (() => ({ ok: false, reason: "Session control is unavailable." })),
        });
        const pending = active.pending;
        active.pending = [];
        for (const packet of pending) {
          observer.observe(packet);
          active.controller.observePacket(packet);
        }
      } catch (error) {
        active.controller?.dispose();
        active.controller = null;
        active.error = errorMessage(error);
        active.pending.length = 0;
        observer.dispose();
        active.observer = null;
        return;
      }
      await observer.whenInjected;
    } catch (error) {
      if (this.session === active) {
        active.error = errorMessage(error);
        active.pending.length = 0;
        active.controller?.dispose();
        active.controller = null;
        active.observer?.dispose();
        active.observer = null;
      }
    }
  }

  private endSession(): void {
    const active = this.session;
    if (!active) return;
    active.ended = true;
    this.session = null;
    active.pending.length = 0;
    if (active.controller) {
      active.controller.dispose();
      active.controller = null;
    }
    if (active.observer) {
      this.renderer.releaseBot();
      active.observer.dispose();
      active.observer = null;
    }
  }

  private requireActiveSession(): ActiveRenderSession {
    const active = this.session;
    if (!active) throw sessionNotActiveError();
    return active;
  }

  private assertObserverAvailable(active: ActiveRenderSession): void {
    const observer = active.observer;
    const failure = active.error ?? observer?.fatalError ?? null;
    if (failure) throw sessionRenderUnavailableError(active.version, failure);
  }

  private requireObserver(action: string): {
    session: ActiveRenderSession;
    observer: SessionObserver;
  } {
    const active = this.requireActiveSession();
    this.assertObserverAvailable(active);
    const observer = active.observer;
    if (!observer) {
      throw sessionNotReadyError(
        `Session is not ready to ${action}`,
        "Cheese is still preparing the packet renderer for the proxied session.",
        "Wait a moment and try again.",
      );
    }
    if (!observer.isReady) {
      throw sessionNotReadyError(
        `Session is not ready to ${action}`,
        "The proxied session is still connecting or logging in.",
        "Wait until the Minecraft client is in the world, then try again.",
      );
    }
    return { session: active, observer };
  }

  private async requireController(action: string): Promise<SessionController> {
    await this.waitForInitialization();
    this.requireObserver(action);
    const controller = this.session?.controller;
    if (!controller) {
      throw sessionNotReadyError(
        `Session is not ready to ${action}`,
        "Cheese is still preparing the session controller.",
        "Wait a moment and try again.",
      );
    }
    return controller;
  }

  private async prepareRender(action: string): Promise<RenderSessionData> {
    await this.waitForInitialization();
    const { session, observer } = this.requireObserver(action);
    return this.renderDataFor(session, observer);
  }

  private renderDataFor(
    session: ActiveRenderSession,
    observer: SessionObserver,
  ): RenderSessionData {
    const bot = observer.bot;
    if (!bot) {
      throw new BotError(
        "session_render_unavailable",
        "Session rendering is unavailable",
        "Cheese could not attach the packet renderer to this session.",
      );
    }
    return {
      username: observer.username || session.username,
      bot,
      hud: observer.getHudState(),
      warnings: this.collectWarnings(observer),
      source: "session",
    };
  }

  private collectWarnings(observer: SessionObserver | null): string[] {
    if (!observer) return [];
    return [...new Set([...observer.getWarnings(), ...this.renderer.getSummary().warnings])];
  }
}
