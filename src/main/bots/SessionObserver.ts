import { EventEmitter } from "node:events";
import type { PacketDirection, ProtocolState } from "@shared/contracts/models";
import { loadVersionData } from "@/main/protocol/catalog";
import { activeTitle, collectHudState, toPoint } from "./botState";
import { createDeferred, type Deferred } from "./deferred";
import { HudEventTracker } from "./hudEvents";
import { type MineflayerModule, requireMineflayerDependency } from "./mineflayerRuntime";
import type { BotChatState, BotHudState, MineflayerBot, Point3 } from "./types";

export interface ObservedSessionPacket {
  direction: PacketDirection;
  state: ProtocolState;
  name: string;
  data: unknown;
}

export interface SessionObserverOptions {
  version: string;
  username: string;
  now: () => number;
  mineflayer: MineflayerModule;
}

type ChatPlugin = (client: EventEmitter, options: Record<string, unknown>) => void;
type MinecraftDataFactory = (version: string) => Record<string, any> | null;

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function fromNotchianYaw(yaw: number): number {
  const twoPi = Math.PI * 2;
  const value = Math.PI - (yaw * Math.PI) / 180;
  return ((value % twoPi) + twoPi) % twoPi;
}

function fromNotchianPitch(pitch: number): number {
  const twoPi = Math.PI * 2;
  const value = -((pitch * Math.PI) / 180) + Math.PI;
  return (((value % twoPi) + twoPi) % twoPi) - Math.PI;
}

function humanizeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "Unknown error");
  return raw.length > 240 ? `${raw.slice(0, 237)}...` : raw;
}

function readOnGroundFlag(packet: Record<string, unknown>): boolean | undefined {
  if (typeof packet.onGround === "boolean") return packet.onGround;
  const flags = packet.flags as Record<string, unknown> | undefined;
  if (flags && typeof flags === "object" && typeof flags.onGround === "boolean") {
    return flags.onGround;
  }
  return undefined;
}

function applyLocalPosition(entity: Record<string, any>, packet: Record<string, unknown>): void {
  const position = entity.position as
    | { set?: (x: number, y: number, z: number) => void }
    | undefined;
  if (
    position &&
    typeof position.set === "function" &&
    finite(packet.x) &&
    finite(packet.y) &&
    finite(packet.z)
  ) {
    position.set(packet.x, packet.y, packet.z);
  }
}

function applyLocalRotation(entity: Record<string, any>, packet: Record<string, unknown>): void {
  if (finite(packet.yaw)) entity.yaw = fromNotchianYaw(packet.yaw);
  if (finite(packet.pitch)) entity.pitch = fromNotchianPitch(packet.pitch);
}

function applyLocalHeldSlot(bot: MineflayerBot, packet: Record<string, unknown>): void {
  const slot = typeof packet.slotId === "number" ? packet.slotId : packet.slot;
  if (finite(slot) && Number.isInteger(slot) && slot >= 0 && slot <= 8) {
    bot.quickBarSlot = slot;
  }
}

/**
 * Minimal protocol client used to feed a packet replay into Mineflayer's
 * plugins without opening a second Minecraft connection. Every outbound write
 * (client settings, keep-alives, teleport confirmations, etc.) is discarded.
 */
class ObserverClient extends EventEmitter {
  username: string;
  uuid: string | null = null;
  state = "login";
  readonly wait_connect = false;
  readonly isServer = false;
  readonly packetsToParse: Record<string, unknown> = {};
  readonly socket = { destroyed: false };
  ended = false;

  constructor(
    readonly version: string,
    username: string,
  ) {
    super();
    this.username = username;
  }

  write(): boolean {
    return true;
  }

  writeRaw(): void {
    // The proxy owns the real socket; the observer never sends packets.
  }

  writeChannel(): void {
    // Custom payload channels are irrelevant to rendering.
  }

  registerChannel(): void {
    // Custom payload channels are irrelevant to rendering.
  }

  unregisterChannel(): void {
    // Custom payload channels are irrelevant to rendering.
  }

  chat(): void {
    // The observer never chats.
  }

  end(reason?: unknown): void {
    if (this.ended) return;
    this.ended = true;
    this.emit("end", reason);
  }
}

/**
 * Packet-fed Mineflayer observer for a real proxied Minecraft session.
 *
 * The observer consumes the final clientbound packets the proxy forwards to the
 * local client (and the client's own movement/look updates), builds the same
 * prismarine world/entities/HUD state a Mineflayer bot would have, and exposes
 * it to BotRenderer. It never sends anything to the server.
 */
export class SessionObserver {
  private readonly now: () => number;
  private readonly initialUsername: string;
  private readonly hudEvents: HudEventTracker;
  private botInstance: MineflayerBot | null = null;
  private client: ObserverClient | null = null;
  private readonly codecVersion: string;
  private mcDataCache: Record<string, any> | null | undefined;
  private readonly failure: string | null = null;
  private disposed = false;
  private injected = false;
  private playLoginSeen = false;
  private chatAttached = false;
  private readonly injection: Deferred = createDeferred();
  readonly whenInjected: Promise<void> = this.injection.promise;
  private readonly queue: ObservedSessionPacket[] = [];
  private readonly warnings: string[] = [];

  constructor(options: SessionObserverOptions) {
    this.now = options.now;
    this.initialUsername = options.username;
    this.codecVersion = options.version;
    this.hudEvents = new HudEventTracker({
      now: this.now,
      getUuidToUsername: () => this.botInstance?.uuidToUsername,
    });

    try {
      const versionData = loadVersionData(options.version);
      this.codecVersion = versionData.version?.minecraftVersion ?? options.version;
    } catch (error) {
      this.failure = humanizeError(error);
      this.injection.resolve();
      return;
    }

    const client = new ObserverClient(this.codecVersion, options.username);
    this.client = client;
    try {
      const bot = options.mineflayer.createBot({
        client,
        username: options.username,
        version: this.codecVersion,
        physicsEnabled: false,
        respawn: false,
        hideErrors: true,
        logErrors: false,
      } as never) as unknown as MineflayerBot;
      this.botInstance = bot;
      bot.on("error", (error: unknown) => {
        this.recordWarning(`Session render observer: ${humanizeError(error)}`);
      });
      this.hudEvents.attach((event, handler) => {
        bot.on(event, handler);
      });
      bot.on("inject_allowed", () => {
        if (this.disposed) {
          this.injection.resolve();
          return;
        }
        this.injected = true;
        this.preloadDimensionCodec();
        this.flushQueue();
        this.injection.resolve();
      });
    } catch (error) {
      this.failure = humanizeError(error);
      this.client = null;
      this.injection.resolve();
    }
  }

  get bot(): MineflayerBot | null {
    return this.botInstance;
  }

  get fatalError(): string | null {
    return this.failure;
  }

  get version(): string {
    return this.codecVersion;
  }

  get username(): string {
    return this.client?.username || this.initialUsername;
  }

  get isReady(): boolean {
    return (
      !this.disposed &&
      this.failure === null &&
      this.injected &&
      this.playLoginSeen &&
      Boolean(this.botInstance?.entity)
    );
  }

  get position(): Point3 | null {
    return toPoint(this.botInstance?.entity?.position);
  }

  get dimension(): string | null {
    const dimension = this.botInstance?.game?.dimension;
    return typeof dimension === "string" ? dimension : null;
  }

  get health(): number | null {
    return finite(this.botInstance?.health) ? this.botInstance.health : null;
  }

  get food(): number | null {
    return finite(this.botInstance?.food) ? this.botInstance.food : null;
  }

  getWarnings(): string[] {
    return [...this.warnings];
  }

  observe(packet: ObservedSessionPacket): void {
    if (this.disposed || this.failure !== null || !this.botInstance) return;
    if (packet.state !== "login" && packet.state !== "configuration" && packet.state !== "play") {
      return;
    }
    if (packet.direction === "outgoing" && packet.state !== "play") return;
    this.queue.push(packet);
    if (this.injected) this.flushQueue();
  }

  getHudState(): BotHudState {
    if (!this.botInstance) {
      throw new Error(this.failure ?? "The session render observer is not available.");
    }
    return collectHudState(this.botInstance, this.hudEvents.snapshot(), this.now());
  }

  getChatState(): BotChatState {
    const events = this.hudEvents.snapshot();
    return {
      messages: events.chat.map((message) => ({ ...message })),
      actionBar: events.actionBar,
      title: activeTitle(events.title, this.now()),
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.queue.length = 0;
    this.injection.resolve();
    const client = this.client;
    if (client && !client.ended) {
      try {
        client.end("session ended");
      } catch {
        // The observer client is in-memory only.
      }
    }
    if (this.botInstance) {
      try {
        this.botInstance.removeAllListeners();
      } catch {
        // Best-effort teardown.
      }
    }
    this.client = null;
    this.botInstance = null;
  }

  private flushQueue(): void {
    while (!this.disposed && this.queue.length > 0) {
      const packet = this.queue.shift()!;
      try {
        this.processPacket(packet);
      } catch (error) {
        this.recordWarning(`Session render ignored ${packet.name}: ${humanizeError(error)}`);
      }
    }
  }

  private processPacket(packet: ObservedSessionPacket): void {
    if (packet.direction === "incoming") {
      this.processIncoming(packet);
      return;
    }
    if (packet.direction === "outgoing" && packet.state === "play") {
      this.applyLocalPlayPacket(packet.name, packet.data);
    }
  }

  private processIncoming(packet: ObservedSessionPacket): void {
    const client = this.client;
    const bot = this.botInstance;
    if (!client || !bot) return;
    try {
      this.hudEvents.observePacket(packet.name, packet.state, packet.data);
    } catch (error) {
      this.recordWarning(`Session HUD ignored ${packet.name}: ${humanizeError(error)}`);
    }
    switch (packet.state) {
      case "login":
        this.handleLoginPacket(packet.name, packet.data, bot);
        break;
      case "configuration":
        this.handleConfigurationPacket(packet.name, packet.data);
        break;
      case "play":
        this.handlePlayPacket(packet.name, packet.data, client);
        break;
      default:
        break;
    }
  }

  private handleLoginPacket(name: string, data: unknown, bot: MineflayerBot): void {
    const client = this.client;
    if (!client || name !== "success" || !data || typeof data !== "object") return;
    const record = data as Record<string, unknown>;
    if (typeof record.username === "string" && record.username) {
      client.username = record.username;
    }
    if (typeof record.uuid === "string" && record.uuid) {
      client.uuid = record.uuid;
    }
    if (bot.supportFeature?.("hasConfigurationState")) {
      client.state = "configuration";
    } else {
      this.enterPlay();
    }
  }

  private handleConfigurationPacket(name: string, data: unknown): void {
    if (name === "finish_configuration") this.enterPlay();
    this.emitPacket(name, "configuration", data);
  }

  private handlePlayPacket(name: string, data: unknown, client: ObserverClient): void {
    if (client.state !== "play") this.enterPlay();
    this.ensureChatBridge();
    if (name === "start_configuration") {
      this.emitPacket(name, "play", data);
      client.state = "configuration";
      return;
    }
    if (name === "login") this.playLoginSeen = true;
    this.emitPacket(name, "play", data);
    if (
      (name === "spawn_entity" || name === "spawn_entity_living") &&
      data &&
      typeof data === "object"
    ) {
      const record = data as Record<string, unknown>;
      if (typeof record.entityId === "number" && typeof record.objectData === "number") {
        this.applyObjectData(record.entityId, record.objectData);
      }
    }
  }

  private enterPlay(): void {
    if (this.client) this.client.state = "play";
    this.ensureChatBridge();
  }

  private emitPacket(name: string, state: ProtocolState, data: unknown): void {
    const client = this.client;
    if (!client) return;
    const meta = { name, state };
    client.emit("packet", data, meta);
    client.emit(name, data, meta);
  }

  private ensureChatBridge(): void {
    if (this.chatAttached) return;
    const client = this.client;
    if (!client) return;
    this.chatAttached = true;
    try {
      const mcData = this.getMinecraftData();
      if (!mcData) {
        this.recordWarning("Session render chat bridge has no data for this version.");
        return;
      }
      if (mcData.supportFeature("signedChat")) {
        const signedChatPlugin = requireMineflayerDependency<ChatPlugin>(
          "minecraft-protocol/src/client/chat.js",
        );
        signedChatPlugin(client, { version: this.codecVersion });
      } else {
        client.on("chat", (packet: Record<string, any> | undefined) => {
          if (!packet) return;
          client.emit(packet.position === 0 ? "playerChat" : "systemChat", {
            formattedMessage: packet.message,
            sender: packet.sender,
            positionId: packet.position,
            verified: false,
          });
        });
      }
    } catch (error) {
      this.recordWarning(`Session render chat bridge failed: ${humanizeError(error)}`);
    }
  }

  private preloadDimensionCodec(): void {
    const bot = this.botInstance;
    const registry = bot?.registry as Record<string, any> | undefined;
    if (!registry || typeof registry.loadDimensionCodec !== "function") return;
    if (registry.dimensionsArray) return;
    try {
      const codec = this.getMinecraftData()?.loginPacket?.dimensionCodec;
      if (!codec) return;
      if (bot?.supportFeature?.("segmentedRegistryCodecData")) {
        for (const entry of Object.values(codec)) {
          if (entry && typeof entry === "object" && "id" in entry && "entries" in entry) {
            try {
              registry.loadDimensionCodec(entry);
            } catch {
              // A single registry entry failing must not block the rest.
            }
          }
        }
      } else {
        registry.loadDimensionCodec(codec);
      }
    } catch {
      // Real servers send registry_data; this fallback only helps minimal servers.
    }
  }

  private getMinecraftData(): Record<string, any> | null {
    if (this.mcDataCache === undefined) {
      const createMcData = requireMineflayerDependency<MinecraftDataFactory>("minecraft-data");
      this.mcDataCache = createMcData(this.codecVersion);
    }
    return this.mcDataCache;
  }

  private applyLocalPlayPacket(name: string, data: unknown): void {
    const bot = this.botInstance;
    const entity = bot?.entity as Record<string, any> | undefined;
    if (!bot || !entity || !data || typeof data !== "object") return;
    const packet = data as Record<string, unknown>;

    if (name === "position" || name === "position_look") {
      applyLocalPosition(entity, packet);
    }
    if (name === "position_look" || name === "look") {
      applyLocalRotation(entity, packet);
    }
    if (name === "position" || name === "position_look" || name === "look" || name === "flying") {
      const onGround = readOnGroundFlag(packet);
      if (onGround !== undefined) entity.onGround = onGround;
    }
    if (name === "held_item_slot") {
      applyLocalHeldSlot(bot, packet);
    }
  }

  private applyObjectData(entityId: number, objectData: number): void {
    const entities = this.botInstance?.entities as Record<number, any> | undefined;
    const entity = entities?.[entityId];
    if (entity && typeof entity === "object") entity.objectData = objectData;
  }

  private recordWarning(message: string): void {
    const normalized = message.replace(/\s+/g, " ").trim();
    if (!normalized) return;
    if (this.warnings.includes(normalized)) return;
    this.warnings.push(normalized);
    if (this.warnings.length > 8) this.warnings.shift();
  }
}
