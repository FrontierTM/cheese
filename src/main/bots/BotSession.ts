import { EventEmitter } from "node:events";
import { Vec3 } from "vec3";
import { BotNavigator } from "./BotNavigator";
import {
  chatText,
  collectHudState,
  describeBotLifecycle,
  type HudEventState,
  roundPoint,
  toFiniteNumber,
  toPoint,
} from "./botState";
import {
  BOT_CHAT_HISTORY_LIMIT,
  BOT_CONTROL_NAMES,
  MINECRAFT_BOT_DEFAULT_MAX_HEALTH,
} from "./constants";
import { clamp } from "./entities/geometry";
import { BotError } from "./errors";
import type {
  BotActionBarState,
  BotAuthMode,
  BotChatMessage,
  BotControlName,
  BotFollowInput,
  BotFollowResult,
  BotHudState,
  BotInfo,
  BotLookInput,
  BotNavigationSnapshot,
  BotStopResult,
  BotTitleState,
  BotWalkInput,
  BotWalkResult,
  MineflayerBot,
} from "./types";

export interface BotSessionOptions {
  id: string;
  label: string | null;
  host: string;
  port: number;
  username: string;
  auth: BotAuthMode;
  requestedVersion: string;
  viewDistance: number;
  bot: MineflayerBot;
  now: () => number;
}

function humanizeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "Unknown error");
  const redacted = raw.replace(/[A-Za-z0-9+/=_-]{80,}/g, "[redacted]");
  return redacted.length > 400 ? `${redacted.slice(0, 397)}...` : redacted;
}

function isControlName(value: string): value is BotControlName {
  return (BOT_CONTROL_NAMES as readonly string[]).includes(value);
}

function normalizeAngle(radians: number): number {
  const twoPi = Math.PI * 2;
  let value = radians % twoPi;
  if (value > Math.PI) value -= twoPi;
  if (value <= -Math.PI) value += twoPi;
  return value;
}

export class BotSession extends EventEmitter {
  readonly id: string;
  readonly bot: MineflayerBot;
  readonly viewDistance: number;
  private readonly now: () => number;
  private readonly info: BotInfo;
  private readonly botListeners: Array<[string, (...args: any[]) => void]> = [];
  private readonly rawClientListeners: Array<[string, (...args: any[]) => void]> = [];
  private readonly cookies = new Map<string, Buffer>();
  private readonly chatHistory: BotChatMessage[] = [];
  private readonly controls = new Set<BotControlName>();
  private readonly controlTimers = new Map<BotControlName, ReturnType<typeof setTimeout>>();
  private readonly navigator: BotNavigator;
  private actionBar: BotActionBarState | null = null;
  private titleState: BotTitleState | null = null;
  private titleTimes = { fadeInTicks: 10, stayTicks: 70, fadeOutTicks: 20 };
  private chatSequence = 0;
  private manualDisconnect = false;
  private closedEmitted = false;

  constructor(options: BotSessionOptions) {
    super();
    this.id = options.id;
    this.bot = options.bot;
    this.viewDistance = options.viewDistance;
    this.now = options.now;
    const createdAt = this.now();
    this.info = {
      id: options.id,
      label: options.label,
      username: options.username,
      host: options.host,
      port: options.port,
      requestedVersion: options.requestedVersion,
      version: null,
      auth: options.auth,
      state: "connecting",
      connected: false,
      spawned: false,
      kicked: false,
      error: null,
      authPrompt: null,
      createdAt,
      connectedAt: null,
      spawnedAt: null,
      endedAt: null,
      lastActivityAt: createdAt,
      position: null,
      dimension: null,
      health: null,
      food: null,
      ping: null,
      warnings: [],
    };
    this.navigator = new BotNavigator(this.bot, this.now, (snapshot) =>
      this.emit("navigation", snapshot),
    );
    this.attachListeners();
    this.attachRawPacketCapture();
  }

  /**
   * Mineflayer does not keep spawn_entity.objectData on the entity, but it is
   * how clients learn a falling block's block state (and minecart variants).
   */
  private attachRawPacketCapture(): void {
    const client = this.bot._client;
    const on = client?.on;
    if (!client || typeof on !== "function") return;
    const handler = (
      packet: Record<string, any> | undefined,
      meta: Record<string, any> | undefined,
    ) => {
      if (meta?.state !== "play" || !packet) return;
      const entityId = packet.entityId;
      const objectData = packet.objectData;
      if (
        (meta.name === "spawn_entity" || meta.name === "spawn_entity_living") &&
        typeof entityId === "number" &&
        typeof objectData === "number"
      ) {
        this.applyObjectData(entityId, objectData);
        // The raw packet event can run before Mineflayer has created the entity.
        queueMicrotask(() => this.applyObjectData(entityId, objectData));
      }
    };
    on.call(client, "packet", handler);
    this.rawClientListeners.push(["packet", handler]);

    /**
     * Servers using cookie-based transfer (for example XeBungee) send a
     * login cookie_request and stall the handshake until the client answers.
     * Mineflayer/minecraft-protocol never answers it, so do it here with an
     * empty value or the most recent value stored by the server.
     */
    const onCookieRequest = (packet: Record<string, any> | undefined) => {
      const cookie = packet?.cookie;
      if (typeof cookie !== "string" || typeof client.write !== "function") return;
      try {
        client.write("cookie_response", {
          key: cookie,
          value: this.cookies.get(cookie) ?? null,
        });
      } catch {
        // Best-effort: the connection may already be closing.
      }
    };
    const onStoreCookie = (packet: Record<string, any> | undefined) => {
      const key = packet?.key;
      const value = packet?.value;
      if (typeof key !== "string" || value === undefined || value === null) return;
      try {
        this.cookies.set(key, Buffer.from(value));
      } catch {
        // Ignore malformed cookie payloads from the server.
      }
    };
    on.call(client, "cookie_request", onCookieRequest);
    on.call(client, "store_cookie", onStoreCookie);
    this.rawClientListeners.push(
      ["cookie_request", onCookieRequest],
      ["store_cookie", onStoreCookie],
    );
  }

  private applyObjectData(entityId: number, objectData: number): void {
    const entities = this.bot.entities;
    const entity = entities && typeof entities === "object" ? entities[entityId] : undefined;
    if (entity && typeof entity === "object") entity.objectData = objectData;
  }

  private attachListeners(): void {
    this.listen("connect", () => {
      this.touch();
      this.emit("state");
    });
    this.listen("login", () => {
      if (this.isTerminal()) return;
      const now = this.now();
      this.info.state = "spawning";
      this.info.connected = true;
      this.info.connectedAt = this.info.connectedAt ?? now;
      this.info.error = null;
      if (typeof this.bot.version === "string" && this.bot.version) {
        this.info.version = this.bot.version;
      }
      this.touch(now);
      this.emit("state");
    });
    this.listen("spawn", () => {
      if (this.manualDisconnect) return;
      const now = this.now();
      this.info.state = "ready";
      this.info.connected = true;
      this.info.spawned = true;
      this.info.connectedAt = this.info.connectedAt ?? now;
      this.info.spawnedAt = now;
      this.info.endedAt = null;
      this.info.error = null;
      this.info.kicked = false;
      if (typeof this.bot.version === "string" && this.bot.version) {
        this.info.version = this.bot.version;
      }
      this.touch(now);
      this.emit("state");
    });
    this.listen("end", (reason: unknown) => {
      this.handleEnd(reason);
    });
    this.listen("kicked", (reason: unknown) => {
      this.info.kicked = true;
      const text = chatText(reason).text;
      this.info.error = text || "The server kicked the bot.";
      this.touch();
      this.emit("state");
    });
    this.listen("error", (error: unknown) => {
      this.info.error = humanizeError(error);
      if (this.info.state === "connecting" || this.info.state === "spawning") {
        this.info.state = "error";
      }
      this.touch();
      this.emit("state");
    });
    this.listen(
      "message",
      (jsonMsg: unknown, position: unknown, sender: unknown, verified: unknown) => {
        const channel =
          position === "system" ? "system" : position === "game_info" ? "game_info" : "chat";
        if (channel === "game_info") return;
        const rendered = chatText(jsonMsg);
        if (!rendered.text.trim()) return;
        let senderName: string | null = null;
        if (typeof sender === "string" && sender) {
          const uuidToUsername = this.bot.uuidToUsername;
          senderName =
            uuidToUsername && typeof uuidToUsername[sender] === "string"
              ? uuidToUsername[sender]
              : sender;
        }
        this.pushChat({
          channel,
          sender: senderName,
          text: rendered.text,
          motd: rendered.motd,
          verified: typeof verified === "boolean" ? verified : null,
        });
        this.touch();
        this.emit("hud");
      },
    );
    this.listen("actionBar", (jsonMsg: unknown) => {
      const rendered = chatText(jsonMsg);
      this.actionBar = {
        text: rendered.text,
        motd: rendered.motd,
        updatedAt: this.now(),
      };
      this.touch();
      this.emit("hud");
    });
    this.listen("title", (text: unknown, type: unknown) => {
      const rendered = typeof text === "string" ? text : chatText(text).motd;
      const next = this.ensureTitleState();
      if (type === "subtitle") next.subtitle = rendered;
      else next.title = rendered;
      next.updatedAt = this.now();
      this.touch();
      this.emit("hud");
    });
    this.listen("title_times", (fadeIn: unknown, stay: unknown, fadeOut: unknown) => {
      this.titleTimes = {
        fadeInTicks: Math.max(0, toFiniteNumber(fadeIn, this.titleTimes.fadeInTicks)),
        stayTicks: Math.max(0, toFiniteNumber(stay, this.titleTimes.stayTicks)),
        fadeOutTicks: Math.max(0, toFiniteNumber(fadeOut, this.titleTimes.fadeOutTicks)),
      };
      const next = this.ensureTitleState();
      Object.assign(next, this.titleTimes);
      next.updatedAt = this.now();
      this.emit("hud");
    });
    this.listen("title_clear", () => {
      this.titleState = null;
      this.emit("hud");
    });
  }

  private listen(event: string, handler: (...args: any[]) => void): void {
    const on = this.bot.on;
    if (typeof on !== "function") return;
    const bound = handler.bind(this);
    on.call(this.bot, event, bound);
    this.botListeners.push([event, bound]);
  }

  private detachListeners(): void {
    const off = this.bot.removeListener ?? this.bot.off;
    if (typeof off !== "function") return;
    for (const [event, handler] of this.botListeners) {
      try {
        off.call(this.bot, event, handler);
      } catch {
        // The bot may already have been torn down.
      }
    }
    this.botListeners.length = 0;
    const client = this.bot._client;
    const offClient = client?.removeListener ?? client?.off;
    if (typeof offClient === "function") {
      for (const [event, handler] of this.rawClientListeners) {
        try {
          offClient.call(client, event, handler);
        } catch {
          // Ignore teardown races on closed protocol clients.
        }
      }
    }
    this.rawClientListeners.length = 0;
  }

  private ensureTitleState(): BotTitleState {
    if (!this.titleState) {
      this.titleState = {
        title: null,
        subtitle: null,
        updatedAt: this.now(),
        ...this.titleTimes,
      };
    }
    return this.titleState;
  }

  private pushChat(input: {
    channel: BotChatMessage["channel"];
    sender: string | null;
    text: string;
    motd: string;
    verified: boolean | null;
  }): void {
    this.chatSequence += 1;
    this.chatHistory.push({
      id: this.chatSequence,
      timestamp: this.now(),
      ...input,
    });
    if (this.chatHistory.length > BOT_CHAT_HISTORY_LIMIT) {
      this.chatHistory.splice(0, this.chatHistory.length - BOT_CHAT_HISTORY_LIMIT);
    }
  }

  private touch(timestamp = this.now()): void {
    this.info.lastActivityAt = timestamp;
  }

  isTerminal(): boolean {
    return this.info.state === "disconnected" || this.info.state === "error";
  }

  private handleEnd(reason: unknown): void {
    if (this.closedEmitted) return;
    this.closedEmitted = true;
    const now = this.now();
    this.clearControlState(false);
    this.info.connected = false;
    this.info.spawned = false;
    this.info.endedAt = now;
    if (!this.manualDisconnect && !this.info.error) {
      const text = chatText(reason).text;
      if (text) this.info.error = text;
    }
    this.info.state = !this.manualDisconnect && this.info.error ? "error" : "disconnected";
    this.touch(now);
    this.navigator.handleBotEnded();
    this.emit("state");
    this.emit("closed");
  }

  private clearControlState(notifyBot: boolean): void {
    for (const timer of this.controlTimers.values()) clearTimeout(timer);
    this.controlTimers.clear();
    for (const control of this.controls) {
      if (notifyBot && typeof this.bot.setControlState === "function") {
        try {
          this.bot.setControlState(control, false);
        } catch {
          // The connection is already closing.
        }
      }
    }
    this.controls.clear();
  }

  refresh(): void {
    if (typeof this.bot.version === "string" && this.bot.version && !this.isTerminal()) {
      this.info.version = this.bot.version;
    }
    const position = toPoint(this.bot.entity?.position);
    this.info.position = position ? roundPoint(position) : null;
    const dimension = this.bot.game?.dimension;
    this.info.dimension = typeof dimension === "string" ? dimension : this.info.dimension;
    if (this.info.state === "ready") {
      this.info.health = clamp(
        toFiniteNumber(this.bot.health, 0),
        0,
        MINECRAFT_BOT_DEFAULT_MAX_HEALTH,
      );
      this.info.food = clamp(toFiniteNumber(this.bot.food, 0), 0, 20);
    }
    const ping = this.bot.player?.ping;
    this.info.ping = typeof ping === "number" && Number.isFinite(ping) ? ping : null;
  }

  getInfo(): BotInfo {
    this.refresh();
    return structuredClone(this.info);
  }

  setWarnings(warnings: string[]): void {
    this.info.warnings = [...new Set(warnings)];
  }

  setAuthPrompt(prompt: BotInfo["authPrompt"]): void {
    this.info.authPrompt = prompt;
    this.emit("state");
  }

  getHudState(): BotHudState {
    this.refresh();
    const events: HudEventState = {
      chat: this.chatHistory,
      actionBar: this.actionBar,
      title: this.titleState,
    };
    return collectHudState(this.bot, events, this.now());
  }

  getControls(): BotControlName[] {
    return [...this.controls].sort();
  }

  getNavigationState(): BotNavigationSnapshot {
    return this.navigator.getSnapshot();
  }

  async walkTo(input: BotWalkInput): Promise<BotWalkResult> {
    this.requireReady("walk");
    this.clearControlState(true);
    const result = await this.navigator.walkTo(input);
    this.touch();
    return result;
  }

  follow(input: BotFollowInput): BotFollowResult {
    this.requireReady("follow a target");
    this.clearControlState(true);
    const result = this.navigator.follow(input);
    this.touch();
    return result;
  }

  stopNavigation(): BotStopResult {
    this.clearControlState(true);
    const result = this.navigator.stop();
    this.touch();
    return result;
  }

  private requireReady(action: string): void {
    if (this.info.state === "ready" && this.info.spawned) return;
    throw new BotError(
      "bot_not_ready",
      `Bot is not ready to ${action}`,
      `Bot ${this.id} is ${describeBotLifecycle(this.info.state)}${this.info.error ? `: ${this.info.error}` : "."}`,
      "Call get_bot_state to inspect the connection, or launch_bot again once the server is reachable.",
      { botId: this.id, state: this.info.state, error: this.info.error },
    );
  }

  chat(messageInput: string, whisperTo?: string): { message: string; whisperTo: string | null } {
    this.requireReady("send chat");
    const message = messageInput.trim();
    if (!message) {
      throw new BotError(
        "invalid_chat_message",
        "Message is empty",
        "Enter a non-empty chat message or command.",
      );
    }
    if (message.length > 256) {
      throw new BotError(
        "invalid_chat_message",
        "Message is too long",
        "Minecraft chat messages are limited to 256 characters.",
      );
    }
    const whisper = whisperTo?.trim() || null;
    if (whisper) {
      if (typeof this.bot.whisper === "function") this.bot.whisper(whisper, message);
      else this.bot.chat(`/tell ${whisper} ${message}`);
    } else {
      this.bot.chat(message);
    }
    this.touch();
    return { message, whisperTo: whisper };
  }

  async look(input: BotLookInput): Promise<{
    yawRadians: number;
    pitchRadians: number;
    yawDegrees: number;
    pitchDegrees: number;
  }> {
    this.requireReady("look around");
    const entity = this.bot.entity ?? {};
    let yaw = toFiniteNumber(entity.yaw, 0);
    let pitch = toFiniteNumber(entity.pitch, 0);
    const force = input.force === true;
    if (input.lookAt) {
      if (typeof this.bot.lookAt !== "function") {
        throw new BotError(
          "bot_control_unavailable",
          "Look unavailable",
          "This bot cannot look at a target.",
        );
      }
      const position = toPoint(entity.position);
      if (!position) {
        throw new BotError(
          "bot_state_unavailable",
          "Position unavailable",
          "The bot has no position yet.",
        );
      }
      const target = new Vec3(input.lookAt.x, input.lookAt.y, input.lookAt.z);
      const eye = new Vec3(
        position.x,
        position.y + toFiniteNumber(entity.eyeHeight, 1.62),
        position.z,
      );
      if (target.distanceSquared(eye) < 1e-12) {
        throw new BotError(
          "invalid_look_target",
          "Invalid look target",
          "The look target is at the bot's eyes.",
        );
      }
      await this.bot.lookAt(target, force);
      yaw = toFiniteNumber(entity.yaw, yaw);
      pitch = toFiniteNumber(entity.pitch, pitch);
    } else {
      if (input.yawDegrees !== undefined) yaw = (input.yawDegrees * Math.PI) / 180;
      if (input.pitchDegrees !== undefined) pitch = (input.pitchDegrees * Math.PI) / 180;
      yaw = normalizeAngle(yaw);
      pitch = clamp(pitch, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
      if (typeof this.bot.look === "function") {
        await this.bot.look(yaw, pitch, force);
      } else {
        if (entity) {
          entity.yaw = yaw;
          entity.pitch = pitch;
        }
      }
    }
    yaw = normalizeAngle(yaw);
    pitch = clamp(pitch, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
    this.touch();
    return {
      yawRadians: yaw,
      pitchRadians: pitch,
      yawDegrees: Math.round(((yaw * 180) / Math.PI) * 100) / 100,
      pitchDegrees: Math.round(((pitch * 180) / Math.PI) * 100) / 100,
    };
  }

  setControl(controlInput: string, state: boolean, durationMs?: number): BotControlName[] {
    this.requireReady("move");
    if (!isControlName(controlInput)) {
      throw new BotError(
        "invalid_control",
        "Unknown movement control",
        `Control “${controlInput}” is not one of ${BOT_CONTROL_NAMES.join(", ")}.`,
      );
    }
    const navigation = this.navigator.getSnapshot();
    if (navigation.status === "walking" || navigation.status === "following") {
      this.navigator.stop();
    }
    const control = controlInput;
    if (state && typeof this.bot.setControlState !== "function") {
      throw new BotError(
        "bot_control_unavailable",
        "Movement unavailable",
        "This bot cannot accept movement controls.",
      );
    }
    if (typeof this.bot.setControlState === "function") this.bot.setControlState(control, state);
    const existingTimer = this.controlTimers.get(control);
    if (existingTimer) clearTimeout(existingTimer);
    this.controlTimers.delete(control);
    if (state) {
      this.controls.add(control);
      if (durationMs !== undefined && durationMs > 0) {
        const timer = setTimeout(() => {
          this.controlTimers.delete(control);
          if (!this.controls.has(control)) return;
          this.controls.delete(control);
          if (typeof this.bot.setControlState === "function") {
            try {
              this.bot.setControlState(control, false);
            } catch {
              // The bot may have disconnected while the control was held.
            }
          }
          this.emit("hud");
        }, durationMs);
        timer.unref?.();
        this.controlTimers.set(control, timer);
      }
    } else {
      this.controls.delete(control);
    }
    this.touch();
    return this.getControls();
  }

  async clickSlot(slot: number, mouseButton: number, mode: number): Promise<void> {
    this.requireReady("click a slot");
    if (typeof this.bot.clickWindow !== "function") {
      throw new BotError(
        "bot_window_unavailable",
        "Window clicks unavailable",
        "This bot cannot click slots.",
      );
    }
    await this.bot.clickWindow(slot, mouseButton, mode);
    this.touch();
  }

  closeWindow(): boolean {
    this.requireReady("close a window");
    if (!this.bot.currentWindow) return false;
    if (typeof this.bot.closeWindow === "function") this.bot.closeWindow(this.bot.currentWindow);
    else this.bot.currentWindow = null;
    this.touch();
    return true;
  }

  waitForReady(timeoutMs: number): Promise<BotInfo> {
    if (this.info.state === "ready" || this.isTerminal()) return Promise.resolve(this.getInfo());
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.off("state", onState);
        resolve(this.getInfo());
      };
      const onState = () => {
        if (this.info.state === "ready" || this.isTerminal()) finish();
      };
      const timer = setTimeout(finish, timeoutMs);
      timer.unref?.();
      this.on("state", onState);
    });
  }

  requestDisconnect(reason = "Disconnected from Cheese MCP"): void {
    this.manualDisconnect = true;
    this.navigator.stop();
    this.clearControlState(true);
    try {
      if (typeof this.bot.quit === "function") this.bot.quit(reason);
      else if (typeof this.bot.end === "function") this.bot.end(reason);
    } catch {
      // Quitting an already closed socket is harmless.
    }
    const now = this.now();
    this.info.connected = false;
    this.info.spawned = false;
    this.info.state = "disconnected";
    this.info.endedAt = this.info.endedAt ?? now;
    this.touch(now);
    if (!this.closedEmitted) {
      this.closedEmitted = true;
      this.emit("state");
      this.emit("closed");
    } else {
      this.emit("state");
    }
  }

  dispose(): void {
    this.manualDisconnect = true;
    this.navigator.dispose();
    this.clearControlState(true);
    this.detachListeners();
    try {
      if (!this.isTerminal() && typeof this.bot.quit === "function")
        this.bot.quit("Cheese is shutting down");
      else if (!this.isTerminal() && typeof this.bot.end === "function")
        this.bot.end("Cheese is shutting down");
    } catch {
      // Best-effort cleanup.
    }
  }
}
