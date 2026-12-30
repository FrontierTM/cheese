import { EventEmitter } from "node:events";
import type { PacketProvenance, ProtocolState } from "@shared/contracts/models";
import { proxyRewritten } from "@shared/protocol/provenance";
import { Vec3 } from "vec3";
import { packetIdFromBuffer } from "../protocol/catalog";
import { serializePacket } from "../protocol/packetSerialize";
import type {
  PacketGate,
  PacketGateDecision,
  PacketGateInput,
} from "../proxy/controllers/proxySessionTypes";
import { BotNavigator } from "./BotNavigator";
import { faceVector, resolveBlockForAction, resolvePlaceTarget } from "./blocks";
import {
  activeTitle,
  chatText,
  collectEntityDetails,
  collectHudState,
  collectInventorySnapshot,
  describeBotLifecycle,
  findEntity,
  roundPoint,
  toFiniteNumber,
  toPoint,
} from "./botState";
import { BOT_CONTROL_NAMES, MINECRAFT_BOT_DEFAULT_MAX_HEALTH } from "./constants";
import { clamp } from "./entities/geometry";
import { BotError } from "./errors";
import { HudEventTracker } from "./hudEvents";
import { requireMineflayerDependency } from "./mineflayerRuntime";
import type { PacketObservation } from "./SessionPacketMonitor";
import type {
  BlockFace,
  BotAuthMode,
  BotBlockSnapshot,
  BotChatState,
  BotControlName,
  BotEntitySnapshot,
  BotFollowInput,
  BotFollowResult,
  BotHudState,
  BotInfo,
  BotItemStack,
  BotLookInput,
  BotNavigationSnapshot,
  BotStopResult,
  BotWalkInput,
  BotWalkResult,
  ItemHand,
  ItemUseAction,
  MineflayerBot,
  Point3,
} from "./types";
import { buildWindowClickPacket, type ClickSlotOverrides } from "./windowClick";

export interface BotSessionOptions {
  label: string | null;
  host: string;
  port: number;
  username: string;
  auth: BotAuthMode;
  requestedVersion: string;
  viewDistance: number;
  bot: MineflayerBot;
  now: () => number;
  /** Receives raw incoming and outgoing packets for shared session packet tools. */
  onPacket?: (observation: PacketObservation) => void;
  /** Shared live interception gate for incoming and outgoing bot traffic. */
  gatePacket?: PacketGate;
}

function normalizeProtocolState(value: unknown): ProtocolState {
  return value === "handshaking" ||
    value === "status" ||
    value === "login" ||
    value === "configuration" ||
    value === "play"
    ? value
    : "play";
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
  readonly bot: MineflayerBot;
  readonly viewDistance: number;
  private readonly now: () => number;
  private readonly info: BotInfo;
  private readonly botListeners: Array<[string, (...args: any[]) => void]> = [];
  private readonly rawClientListeners: Array<[string, (...args: any[]) => void]> = [];
  private readonly cookies = new Map<string, Buffer>();
  private readonly windowStateIds = new Map<number, number>();
  private nextWindowActionId = 1;
  private readonly controls = new Set<BotControlName>();
  private readonly controlTimers = new Map<BotControlName, ReturnType<typeof setTimeout>>();
  private readonly itemUseTimers = new Map<ItemHand, ReturnType<typeof setTimeout>>();
  private readonly navigator: BotNavigator;
  private readonly hudEvents: HudEventTracker;
  private readonly onPacket?: (observation: PacketObservation) => void;
  private readonly gatePacket?: PacketGate;
  private readonly rewrittenIncomingMeta = new WeakMap<object, PacketProvenance>();
  private rawClientWrite: {
    original: (...args: any[]) => any;
    wrapped: (...args: any[]) => any;
  } | null = null;
  private rawClientEmit: {
    original: (...args: any[]) => any;
    wrapped: (...args: any[]) => any;
  } | null = null;
  private manualDisconnect = false;
  private closedEmitted = false;
  private disposed = false;

  constructor(options: BotSessionOptions) {
    super();
    this.bot = options.bot;
    this.viewDistance = options.viewDistance;
    this.now = options.now;
    this.onPacket = options.onPacket;
    this.gatePacket = options.gatePacket;
    const createdAt = this.now();
    this.info = {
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
    this.hudEvents = new HudEventTracker({
      now: this.now,
      getUuidToUsername: () => this.bot.uuidToUsername,
      onChanged: () => {
        this.touch();
        this.emit("hud");
      },
    });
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
      raw?: unknown,
    ) => {
      if (packet && typeof meta?.name === "string") {
        try {
          this.hudEvents.observePacket(
            meta.name,
            typeof meta.state === "string" ? meta.state : undefined,
            packet,
          );
        } catch {
          // Raw HUD observation must never interfere with the Mineflayer client.
        }
        try {
          const payload = raw instanceof Uint8Array ? Buffer.from(raw) : undefined;
          const provenance =
            meta && typeof meta === "object" ? this.rewrittenIncomingMeta.get(meta) : undefined;
          this.onPacket?.({
            timestamp: this.now(),
            direction: "incoming",
            state: normalizeProtocolState(meta.state),
            name: meta.name,
            data: packet,
            ...(payload && payload.length > 0 ? { raw: payload } : {}),
            ...(provenance ? { provenance } : {}),
            version: this.resolvePacketVersion(),
          });
        } catch {
          // Packet observation must never interfere with the Mineflayer client.
        }
      }
      if (meta?.state !== "play" || !packet) return;
      if (meta.name === "window_items" || meta.name === "set_slot") {
        if (Number.isFinite(packet.windowId) && Number.isFinite(packet.stateId)) {
          this.windowStateIds.set(Math.trunc(packet.windowId), Math.trunc(packet.stateId));
        }
      } else if (meta.name === "login" || meta.name === "respawn") {
        this.windowStateIds.clear();
      }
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

    const originalEmit = client.emit;
    const gatePacket = this.gatePacket;
    const now = this.now;
    const rewrittenIncomingMeta = this.rewrittenIncomingMeta;
    const serializeObservedPacket = this.serializeObservedPacket.bind(this);
    const resolveVersion = () => this.resolvePacketVersion();
    const packetIdFor = (raw: Buffer) => this.packetIdForRaw(raw);
    const isPromiseLike = (
      value: PacketGateDecision | Promise<PacketGateDecision>,
    ): value is Promise<PacketGateDecision> =>
      typeof (value as { then?: unknown } | null)?.then === "function";

    if (typeof originalEmit === "function" && typeof gatePacket === "function") {
      interface PendingIncoming {
        captured: Array<{ event: string; args: any[] }>;
        tailEvents: string[];
        tailIndex: number;
      }
      const pendingTails = new Set<PendingIncoming>();
      const replayIncoming = (
        captured: Array<{ event: string; args: any[] }>,
        meta: Record<string, any>,
        decision: PacketGateDecision | null,
      ) => {
        if (this.disposed || this.isTerminal()) return;
        if (decision?.action === "drop") return;
        if (decision?.action !== "replace") {
          for (const entry of captured) {
            originalEmit.apply(client, [entry.event, ...entry.args]);
          }
          return;
        }
        const raw = Buffer.from(decision.raw);
        const metaClone = { ...meta, size: raw.length };
        rewrittenIncomingMeta.set(metaClone, proxyRewritten("intercept_rewritten"));
        for (const entry of captured) {
          if (entry.event === "packet") {
            originalEmit.call(client, "packet", decision.data, metaClone, raw, raw);
          } else if (entry.event === meta.name) {
            originalEmit.call(client, entry.event, decision.data, metaClone);
          } else if (entry.event === `raw.${meta.name}` || entry.event === "raw") {
            originalEmit.call(client, entry.event, raw, metaClone);
          } else {
            originalEmit.apply(client, [entry.event, ...entry.args]);
          }
        }
      };
      const suppressIncomingTails = (meta: Record<string, any>): void => {
        const pending: PendingIncoming = {
          captured: [],
          tailEvents: [meta.name, `raw.${meta.name}`, "raw"],
          tailIndex: 0,
        };
        pendingTails.add(pending);
        queueMicrotask(() => pendingTails.delete(pending));
      };
      const wrappedEmit = function (this: unknown, event: string | symbol, ...args: any[]) {
        if (event !== "packet") {
          if (typeof event === "string") {
            for (const pending of pendingTails) {
              if (pending.tailEvents[pending.tailIndex] === event) {
                pending.captured.push({ event, args });
                pending.tailIndex += 1;
                if (pending.tailIndex >= pending.tailEvents.length) pendingTails.delete(pending);
                return false;
              }
            }
          }
          return originalEmit.apply(this, [event, ...args]);
        }
        const data = args[0] as unknown;
        const meta = args[1] as Record<string, any> | undefined;
        if (!meta || typeof meta.name !== "string") {
          return originalEmit.apply(this, [event, ...args]);
        }
        const state = normalizeProtocolState(meta.state);
        const raw = args[2] instanceof Uint8Array ? Buffer.from(args[2]) : Buffer.alloc(0);
        const input: PacketGateInput = {
          version: resolveVersion(),
          state,
          direction: "incoming",
          name: meta.name,
          packetId: packetIdFor(raw),
          data,
          raw,
          timestamp: now(),
        };
        let outcome: PacketGateDecision | Promise<PacketGateDecision>;
        try {
          outcome = gatePacket(input);
        } catch {
          outcome = { action: "allow" };
        }
        if (isPromiseLike(outcome)) {
          const pending: PendingIncoming = {
            captured: [{ event: "packet", args }],
            tailEvents: [meta.name, `raw.${meta.name}`, "raw"],
            tailIndex: 0,
          };
          pendingTails.add(pending);
          queueMicrotask(() => pendingTails.delete(pending));
          void Promise.resolve(outcome).then(
            (decision) => replayIncoming(pending.captured, meta, decision),
            () => replayIncoming(pending.captured, meta, { action: "allow" }),
          );
          return false;
        }
        if (!outcome || outcome.action === "allow") {
          return originalEmit.apply(this, [event, ...args]);
        }
        if (outcome.action === "drop") {
          suppressIncomingTails(meta);
          return false;
        }
        // Synchronous replace: emit the rewritten event group and suppress the
        // original tail events that minecraft-protocol emits right after packet.
        const rawBuffer = Buffer.from(outcome.raw);
        const metaClone = { ...meta, size: rawBuffer.length };
        rewrittenIncomingMeta.set(metaClone, proxyRewritten("intercept_rewritten"));
        originalEmit.call(client, "packet", outcome.data, metaClone, rawBuffer, rawBuffer);
        originalEmit.call(client, meta.name, outcome.data, metaClone);
        originalEmit.call(client, `raw.${meta.name}`, rawBuffer, metaClone);
        originalEmit.call(client, "raw", rawBuffer, metaClone);
        suppressIncomingTails(meta);
        return false;
      };
      try {
        client.emit = wrappedEmit;
        this.rawClientEmit = { original: originalEmit, wrapped: wrappedEmit };
      } catch {
        // Some instrumented clients expose a read-only emit method.
      }
    }

    const originalWrite = client.write;
    if (typeof originalWrite === "function" && (this.onPacket || this.gatePacket)) {
      const onPacket = this.onPacket;
      const selfGate = this.gatePacket;
      const selfDisposed = () => this.disposed;
      const selfTerminal = () => this.isTerminal();
      const observeOutgoing = (
        state: ProtocolState,
        name: string,
        data: unknown,
        raw: Buffer | undefined,
        provenance?: PacketProvenance,
      ): void => {
        if (!onPacket) return;
        try {
          onPacket({
            timestamp: now(),
            direction: "outgoing",
            state,
            name,
            data,
            ...(raw ? { raw } : {}),
            ...(provenance ? { provenance } : {}),
            version: resolveVersion(),
          });
        } catch {
          // Packet observation must never interfere with the Mineflayer client.
        }
      };
      const deliverReplacement = (
        receiver: unknown,
        state: ProtocolState,
        name: string,
        data: unknown,
        raw: Buffer,
      ): void => {
        observeOutgoing(state, name, data, raw, proxyRewritten("intercept_rewritten"));
        try {
          if (typeof client.writeRaw === "function") {
            client.writeRaw(raw);
          } else {
            originalWrite.call(receiver, name, data);
          }
        } catch {
          // The connection may have closed while the packet was paused.
        }
      };
      const wrappedWrite = function (this: unknown, name: string, params?: unknown) {
        if (typeof name !== "string") return originalWrite.call(this, name, params);
        const state = normalizeProtocolState(client.state);
        const raw = serializeObservedPacket(state, name, params);
        const gate = selfGate;
        if (typeof gate !== "function") {
          observeOutgoing(state, name, params, raw);
          return originalWrite.call(this, name, params);
        }
        const payload = raw ?? Buffer.alloc(0);
        let outcome: PacketGateDecision | Promise<PacketGateDecision>;
        try {
          outcome = gate({
            version: resolveVersion(),
            state,
            direction: "outgoing",
            name,
            packetId: packetIdFor(payload),
            data: params ?? {},
            raw: payload,
            timestamp: now(),
          });
        } catch {
          outcome = { action: "allow" };
        }
        const deliverAllowed = () => {
          if (selfDisposed() || selfTerminal()) return;
          observeOutgoing(state, name, params, raw);
          try {
            originalWrite.call(this, name, params);
          } catch {
            // The connection may have closed while the packet was paused.
          }
        };
        if (isPromiseLike(outcome)) {
          void Promise.resolve(outcome).then((decision) => {
            if (!decision || decision.action === "allow") {
              deliverAllowed();
            } else if (decision.action === "replace") {
              if (selfDisposed() || selfTerminal()) return;
              deliverReplacement(this, state, name, decision.data, decision.raw);
            }
          }, deliverAllowed);
          return;
        }
        if (!outcome || outcome.action === "allow") {
          observeOutgoing(state, name, params, raw);
          return originalWrite.call(this, name, params);
        }
        if (outcome.action === "drop") return;
        if (outcome.action === "replace") {
          deliverReplacement(this, state, name, outcome.data, outcome.raw);
          return;
        }
        observeOutgoing(state, name, params, raw);
        return originalWrite.call(this, name, params);
      };
      try {
        client.write = wrappedWrite;
        this.rawClientWrite = { original: originalWrite, wrapped: wrappedWrite };
      } catch {
        // Some instrumented clients expose a read-only write method.
      }
    }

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

  private resolvePacketVersion(): string {
    return typeof this.bot.version === "string" && this.bot.version
      ? this.bot.version
      : (this.info.version ?? this.info.requestedVersion);
  }

  private packetIdForRaw(raw: Buffer): number {
    if (raw.length === 0) return 0;
    try {
      return packetIdFromBuffer(raw);
    } catch {
      return 0;
    }
  }

  private serializeObservedPacket(
    state: ProtocolState,
    name: string,
    data: unknown,
  ): Buffer | undefined {
    try {
      return serializePacket({
        version: this.resolvePacketVersion(),
        state,
        direction: "outgoing",
        name,
        data:
          data && typeof data === "object" && !Array.isArray(data)
            ? (data as Record<string, unknown>)
            : {},
      });
    } catch {
      return undefined;
    }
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
    this.hudEvents.attach((event, handler) => this.listen(event, handler));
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
    if (this.rawClientWrite && client && client.write === this.rawClientWrite.wrapped) {
      try {
        client.write = this.rawClientWrite.original;
      } catch {
        // The client may already be torn down.
      }
    }
    this.rawClientWrite = null;
    if (this.rawClientEmit && client && client.emit === this.rawClientEmit.wrapped) {
      try {
        client.emit = this.rawClientEmit.original;
      } catch {
        // The client may already be torn down.
      }
    }
    this.rawClientEmit = null;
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
    this.clearItemUseTimers();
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
    return collectHudState(this.bot, this.hudEvents.snapshot(), this.now());
  }

  getChatState(): BotChatState {
    this.refresh();
    const events = this.hudEvents.snapshot();
    return {
      messages: events.chat.map((message) => ({ ...message })),
      actionBar: events.actionBar,
      title: activeTitle(events.title, this.now()),
    };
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
      `The bot is ${describeBotLifecycle(this.info.state)}${this.info.error ? `: ${this.info.error}` : "."}`,
      "Call get_state to inspect the connection, or launch_bot again once the server is reachable.",
      { state: this.info.state, error: this.info.error },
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

  selectSlot(slot: number): { selectedSlot: number; heldItem: BotItemStack | null } {
    this.requireReady("select a hotbar slot");
    if (!Number.isInteger(slot) || slot < 0 || slot > 8) {
      throw new BotError(
        "invalid_hotbar_slot",
        "Invalid hotbar slot",
        "The hotbar slot must be an integer from 0 to 8.",
      );
    }
    const bot = this.bot as Record<string, any>;
    if (typeof bot.setQuickBarSlot === "function") {
      bot.setQuickBarSlot(slot);
    } else if (typeof bot._client?.write === "function") {
      bot.quickBarSlot = slot;
      bot._client.write("held_item_slot", { slotId: slot });
      if (typeof bot.updateHeldItem === "function") bot.updateHeldItem();
    } else if (bot.inventory && typeof bot.inventory === "object") {
      bot.quickBarSlot = slot;
      if (typeof bot.updateHeldItem === "function") bot.updateHeldItem();
    } else {
      throw new BotError(
        "bot_control_unavailable",
        "Hotbar selection unavailable",
        "This bot cannot change its selected hotbar slot.",
      );
    }
    this.touch();
    return {
      selectedSlot: slot,
      heldItem: collectInventorySnapshot(bot).heldItem,
    };
  }

  async clickSlot(
    slot: number,
    mouseButton: number,
    mode: number,
    overrides?: ClickSlotOverrides,
  ): Promise<{
    packet?: { name: string; params: Record<string, unknown> };
  }> {
    this.requireReady("click a slot");
    if (overrides !== undefined) {
      const window = this.bot.currentWindow ?? this.bot.inventory;
      if (!window || typeof window !== "object") {
        throw new BotError(
          "bot_window_unavailable",
          "Inventory unavailable",
          "The bot has no inventory or open window to click.",
        );
      }
      if (typeof this.bot._client?.write !== "function") {
        throw new BotError(
          "bot_window_unavailable",
          "Window clicks unavailable",
          "This bot cannot send window click packets.",
        );
      }
      const windowId = Number.isFinite(window.id) ? Math.trunc(window.id) : 0;
      const Item = requireMineflayerDependency<(registry: unknown) => any>("prismarine-item");
      const packet = buildWindowClickPacket({
        version: this.resolvePacketVersion(),
        window,
        slot,
        mouseButton,
        mode,
        actionId: this.nextWindowActionId++,
        stateId: this.windowStateIds.get(windowId) ?? 0,
        registry: this.bot.registry,
        itemFactory: Item,
        overrides,
      });
      this.bot._client.write(packet.name, packet.params);
      this.touch();
      return { packet };
    }
    if (typeof this.bot.clickWindow !== "function") {
      throw new BotError(
        "bot_window_unavailable",
        "Window clicks unavailable",
        "This bot cannot click slots.",
      );
    }
    await this.bot.clickWindow(slot, mouseButton, mode);
    this.touch();
    return {};
  }

  performItemUse(input: { hand: ItemHand; action: ItemUseAction; durationMs?: number }): {
    hand: ItemHand;
    action: ItemUseAction;
    using: boolean;
    durationMs: number | null;
  } {
    this.requireReady("use an item");
    const hand = input.hand;
    const inventory = collectInventorySnapshot(this.bot);
    const item = hand === "offhand" ? inventory.offhand : inventory.heldItem;
    const existingTimer = this.itemUseTimers.get(hand);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.itemUseTimers.delete(hand);
    }
    if (input.action === "release") {
      if (typeof this.bot.deactivateItem !== "function") {
        throw new BotError(
          "bot_control_unavailable",
          "Item use unavailable",
          "This bot cannot release the use-item action.",
        );
      }
      this.bot.deactivateItem();
      this.touch();
      return { hand, action: "release", using: false, durationMs: null };
    }
    if (!item) {
      throw new BotError(
        "empty_hand",
        "No item in hand",
        hand === "offhand" ? "The offhand slot is empty." : "The selected hotbar slot is empty.",
        "Use get_inventory, then select_slot or move an item into that hand.",
      );
    }
    if (typeof this.bot.activateItem !== "function") {
      throw new BotError(
        "bot_control_unavailable",
        "Item use unavailable",
        "This bot cannot use held items.",
      );
    }
    this.bot.activateItem(hand === "offhand");
    let durationMs: number | null = null;
    if (input.durationMs !== undefined && input.durationMs > 0) {
      durationMs = Math.trunc(input.durationMs);
      const timer = setTimeout(() => {
        this.itemUseTimers.delete(hand);
        if (this.isTerminal()) return;
        try {
          if (typeof this.bot.deactivateItem === "function") this.bot.deactivateItem();
          this.touch();
        } catch {
          // The bot may have disconnected while the item was in use.
        }
      }, durationMs);
      timer.unref?.();
      this.itemUseTimers.set(hand, timer);
    }
    this.touch();
    return { hand, action: "use", using: true, durationMs };
  }

  async interactBlock(input: {
    x: number;
    y: number;
    z: number;
    face: BlockFace;
    hand: ItemHand;
  }): Promise<{
    position: Point3;
    face: BlockFace;
    hand: ItemHand;
    block: BotBlockSnapshot;
    interacted: true;
  }> {
    this.requireReady("interact with a block");
    const position: Point3 = {
      x: Math.trunc(input.x),
      y: Math.trunc(input.y),
      z: Math.trunc(input.z),
    };
    const resolved = resolveBlockForAction(this.bot, position);
    if (typeof this.bot.activateBlock !== "function") {
      throw new BotError(
        "bot_control_unavailable",
        "Block interaction unavailable",
        "This bot cannot activate blocks.",
      );
    }
    const vector = faceVector(input.face);
    const direction = new Vec3(vector.x, vector.y, vector.z);
    const cursor = new Vec3(0.5 + vector.x * 0.5, 0.5 + vector.y * 0.5, 0.5 + vector.z * 0.5);
    await this.bot.activateBlock(resolved.block, direction, cursor);
    this.touch();
    return {
      position: resolved.snapshot.position,
      face: input.face,
      hand: input.hand,
      block: resolved.snapshot,
      interacted: true,
    };
  }

  async placeBlock(input: {
    x: number;
    y: number;
    z: number;
    against: BlockFace;
    hand: ItemHand;
  }): Promise<{
    position: Point3;
    supportPosition: Point3;
    against: BlockFace;
    face: BlockFace;
    hand: ItemHand;
    support: BotBlockSnapshot;
    sent: true;
  }> {
    this.requireReady("place a block");
    const target = resolvePlaceTarget(
      this.bot,
      { x: Math.trunc(input.x), y: Math.trunc(input.y), z: Math.trunc(input.z) },
      input.against,
    );
    const inventory = collectInventorySnapshot(this.bot);
    const item = input.hand === "offhand" ? inventory.offhand : inventory.heldItem;
    if (!item) {
      throw new BotError(
        "empty_hand",
        "No item in hand",
        input.hand === "offhand"
          ? "The offhand slot is empty."
          : "The selected hotbar slot is empty.",
        "Use get_inventory, then select_slot or move a block into that hand.",
      );
    }
    const vector = faceVector(target.clickedFace);
    const face = new Vec3(vector.x, vector.y, vector.z);
    if (input.hand === "offhand" && typeof this.bot._genericPlace === "function") {
      await this.bot._genericPlace(target.supportBlock, face, {
        offhand: true,
        swingArm: "left",
      });
    } else if (typeof this.bot.placeBlock === "function") {
      await this.bot.placeBlock(target.supportBlock, face);
    } else {
      throw new BotError(
        "bot_control_unavailable",
        "Block placement unavailable",
        "This bot cannot place blocks.",
      );
    }
    this.touch();
    return {
      position: target.target,
      supportPosition: target.supportPosition,
      against: input.against,
      face: target.clickedFace,
      hand: input.hand,
      support: target.support,
      sent: true,
    };
  }

  async breakBlock(input: { x: number; y: number; z: number }): Promise<{
    position: Point3;
    face: BlockFace;
    block: BotBlockSnapshot;
    sent: true;
    waitedMs: number;
  }> {
    this.requireReady("break a block");
    const position: Point3 = {
      x: Math.trunc(input.x),
      y: Math.trunc(input.y),
      z: Math.trunc(input.z),
    };
    const resolved = resolveBlockForAction(this.bot, position, { requireDiggable: true });
    if (typeof this.bot.dig !== "function") {
      throw new BotError(
        "bot_control_unavailable",
        "Digging unavailable",
        "This bot cannot dig blocks.",
      );
    }
    const startedAt = this.now();
    await this.bot.dig(resolved.block, true);
    this.touch();
    return {
      position: resolved.snapshot.position,
      face: "top",
      block: resolved.snapshot,
      sent: true,
      waitedMs: Math.max(0, this.now() - startedAt),
    };
  }

  attackEntity(entityId: number): {
    entityId: number;
    entity: BotEntitySnapshot | null;
    sent: true;
  } {
    this.requireReady("attack an entity");
    const raw = this.requireEntityTarget(entityId);
    if (typeof this.bot.attack !== "function") {
      throw new BotError(
        "bot_control_unavailable",
        "Attack unavailable",
        "This bot cannot attack entities.",
      );
    }
    this.bot.attack(raw);
    this.touch();
    return {
      entityId,
      entity: collectEntityDetails(this.bot, entityId),
      sent: true,
    };
  }

  async interactEntity(
    entityId: number,
    hand: ItemHand,
  ): Promise<{
    entityId: number;
    hand: ItemHand;
    entity: BotEntitySnapshot | null;
    sent: true;
  }> {
    this.requireReady("interact with an entity");
    const raw = this.requireEntityTarget(entityId);
    if (hand === "main" && typeof this.bot.activateEntity === "function") {
      await this.bot.activateEntity(raw);
    } else if (typeof this.bot._client?.write === "function") {
      try {
        this.bot._client.write("use_entity", {
          target: raw.id,
          mouse: 0,
          hand: hand === "offhand" ? 1 : 0,
          location: new Vec3(0, 0, 0),
          sneaking: this.controls.has("sneak"),
        });
      } catch (error) {
        throw new BotError(
          "bot_send_failed",
          "Could not interact with entity",
          humanizeError(error),
        );
      }
    } else {
      throw new BotError(
        "bot_control_unavailable",
        "Entity interaction unavailable",
        "This bot cannot interact with entities.",
      );
    }
    this.touch();
    return {
      entityId,
      hand,
      entity: collectEntityDetails(this.bot, entityId),
      sent: true,
    };
  }

  respawn(force: boolean): { sent: boolean; aliveBefore: boolean } {
    this.requireReady("respawn");
    const health = toFiniteNumber(this.bot.health, Number.NaN);
    const alive = this.bot.isAlive !== false && (!Number.isFinite(health) || health > 0);
    if (alive && !force) {
      return { sent: false, aliveBefore: true };
    }
    if (typeof this.bot._client?.write !== "function") {
      throw new BotError(
        "bot_control_unavailable",
        "Respawn unavailable",
        "This bot cannot send the respawn command.",
      );
    }
    try {
      const payload = this.bot.supportFeature?.("respawnIsPayload")
        ? { payload: 0 }
        : { actionId: "perform_respawn" };
      this.bot._client.write("client_command", payload);
    } catch (error) {
      throw new BotError("bot_send_failed", "Could not request respawn", humanizeError(error));
    }
    this.touch();
    return { sent: true, aliveBefore: alive };
  }

  sendPlayPacket(name: string, data: Record<string, unknown>): { name: string; sent: true } {
    this.requireReady("send a packet");
    const packetName = name.trim();
    if (!packetName) {
      throw new BotError(
        "invalid_packet_name",
        "Packet name is empty",
        "Pass the serverbound play packet name to send.",
      );
    }
    if (typeof this.bot._client?.write !== "function") {
      throw new BotError(
        "bot_send_failed",
        "Packet send unavailable",
        "This bot cannot send raw packets.",
      );
    }
    try {
      this.bot._client.write(packetName, data);
    } catch (error) {
      throw new BotError("bot_send_failed", `Could not send ${packetName}`, humanizeError(error));
    }
    this.touch();
    return { name: packetName, sent: true };
  }

  sendPlayRawPacket(raw: Buffer): {
    name: "raw_payload";
    sent: true;
    rawBytes: number;
    rawHex: string;
  } {
    this.requireReady("send a raw packet");
    if (raw.length === 0) {
      throw new BotError(
        "invalid_raw_hex",
        "Raw packet payload is empty",
        "Pass at least one payload byte including the packet id.",
      );
    }
    const client = this.bot._client;
    if (typeof client?.writeRaw !== "function") {
      throw new BotError(
        "bot_send_failed",
        "Raw packet send unavailable",
        "This bot cannot write raw packet payloads.",
      );
    }
    try {
      client.writeRaw(Buffer.from(raw));
    } catch (error) {
      throw new BotError(
        "bot_send_failed",
        "Could not send raw packet payload",
        humanizeError(error),
      );
    }
    this.touch();
    return {
      name: "raw_payload",
      sent: true,
      rawBytes: raw.length,
      rawHex: raw.toString("hex"),
    };
  }

  private requireEntityTarget(entityId: number): Record<string, any> {
    if (!Number.isInteger(entityId)) {
      throw new BotError(
        "invalid_entity_id",
        "Invalid entity id",
        "The entity id must be an integer.",
        "Call get_entities to list nearby entity ids.",
      );
    }
    const ownId = this.bot.entity?.id;
    if (typeof ownId === "number" && ownId === entityId) {
      throw new BotError(
        "invalid_entity_target",
        "Cannot target yourself",
        "The active player entity cannot attack or interact with itself.",
        "Pick another entity id from get_entities.",
      );
    }
    const raw = findEntity(this.bot, entityId);
    if (!raw) {
      throw new BotError(
        "entity_not_found",
        "Entity not found",
        `No tracked entity with id ${entityId} exists in this session.`,
        "Call get_entities or wait_for_entity to find a current entity id.",
      );
    }
    return raw;
  }

  private clearItemUseTimers(): void {
    for (const timer of this.itemUseTimers.values()) clearTimeout(timer);
    this.itemUseTimers.clear();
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
    this.clearItemUseTimers();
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
    this.disposed = true;
    this.manualDisconnect = true;
    this.navigator.dispose();
    this.clearControlState(true);
    this.clearItemUseTimers();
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
