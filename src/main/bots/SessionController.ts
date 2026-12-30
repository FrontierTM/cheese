import type { PacketDirection, ProtocolState } from "@shared/contracts/models";
import { goals, type Movements, pathfinder } from "mineflayer-pathfinder";
import { Vec3 } from "vec3";
import { loadVersionData, supportsFeature } from "@/main/protocol/catalog";
import type {
  LocalPlayPacketDecision,
  LocalPlayPacketInput,
} from "@/main/proxy/controllers/proxySessionTypes";
import { serializeWindow, toFiniteNumber } from "./botState";
import { BOT_CONTROL_NAMES } from "./constants";
import { BotError } from "./errors";
import { requireMineflayerDependency } from "./mineflayerRuntime";
import {
  createBotMovements,
  createIdleNavigation,
  distanceBetween,
  resolveFollowTarget,
} from "./navigationHelpers";
import type { SessionObserver } from "./SessionObserver";
import type {
  BotControlName,
  BotFollowInput,
  BotFollowResult,
  BotLookInput,
  BotNavigationGoal,
  BotNavigationPathStatus,
  BotNavigationSnapshot,
  BotStopResult,
  BotWalkInput,
  BotWalkResult,
  BotWindowSnapshot,
  MineflayerBot,
  Point3,
} from "./types";

export type SessionPacketResult = { ok: true } | { ok: false; reason: string };

export interface ObservedPlayPacket {
  direction: PacketDirection;
  state: ProtocolState;
  name: string;
  data: unknown;
}

export interface SessionControllerOptions {
  observer: SessionObserver;
  version: string;
  now: () => number;
  sendServerPacket: (name: string, data: Record<string, unknown>) => SessionPacketResult;
  sendClientPacket: (name: string, data: Record<string, unknown>) => SessionPacketResult;
  sendChat: (text: string) => SessionPacketResult;
}

interface MotionState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  onGround: boolean;
}

interface ParsedClientMotion {
  state: MotionState;
  hasPosition: boolean;
  hasLook: boolean;
}

interface PacketFieldInfo {
  name: string;
  type: unknown;
}

const TWO_PI = Math.PI * 2;
const TICK_MS = 50;
const SYNTHETIC_TELEPORT_START = 0x4000_0000;
const POSITION_TOLERANCE = 0.1;
const LOOK_TOLERANCE = 0.02;
const FOLLOW_REPATH_MS = 250;
const WALK_SPEED = 4.317;
const SPRINT_SPEED = 5.612;
const SNEAK_SPEED = 1.295;
const JUMP_VELOCITY = 8.4;
const GRAVITY = 28;

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeAngle(radians: number): number {
  let value = radians % TWO_PI;
  if (value > Math.PI) value -= TWO_PI;
  if (value <= -Math.PI) value += TWO_PI;
  return value;
}

function euclideanMod(value: number, mod: number): number {
  const result = value % mod;
  return result < 0 ? result + mod : result;
}

function fromNotchianYaw(yawDegrees: number): number {
  return euclideanMod(Math.PI - (yawDegrees * Math.PI) / 180, TWO_PI);
}

function fromNotchianPitch(pitchDegrees: number): number {
  return euclideanMod(-(pitchDegrees * Math.PI) / 180 + Math.PI, TWO_PI) - Math.PI;
}

function toNotchianYaw(yaw: number): number {
  return ((Math.PI - yaw) * 180) / Math.PI;
}

function toNotchianPitch(pitch: number): number {
  return (-pitch * 180) / Math.PI;
}

function angleDifference(left: number, right: number): number {
  const diff = ((((left - right + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
  return Math.abs(diff);
}

function roundDegrees(radians: number): number {
  return Math.round(((radians * 180) / Math.PI) * 100) / 100;
}

function humanizeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.length > 300 ? `${raw.slice(0, 297)}...` : raw;
}

function fieldInfos(
  data: ReturnType<typeof loadVersionData>,
  state: "play",
  direction: "toClient" | "toServer",
  packetName: string,
): PacketFieldInfo[] {
  const protocolData = data.protocol as unknown as Record<string, any>;
  const types = protocolData[state]?.[direction]?.types as Record<string, unknown> | undefined;
  const definition = types?.[`packet_${packetName}`];
  const fields = Array.isArray(definition) && Array.isArray(definition[1]) ? definition[1] : [];
  const infos: PacketFieldInfo[] = [];
  for (const field of fields) {
    if (Array.isArray(field) && typeof field[0] === "string") {
      infos.push({ name: field[0], type: field[1] ?? (field[0] as { type?: unknown }).type });
      continue;
    }
    if (field && typeof field === "object") {
      const record = field as { name?: unknown; type?: unknown };
      if (typeof record.name === "string") {
        infos.push({ name: record.name, type: record.type });
      }
    }
  }
  return infos;
}

function typeIncludes(type: unknown, text: string): boolean {
  if (typeof type === "string") return type === text || type.includes(text);
  if (Array.isArray(type)) return type.some((entry) => typeIncludes(entry, text));
  if (type && typeof type === "object") return JSON.stringify(type).includes(text);
  return false;
}

function readOnGround(packet: Record<string, unknown>): boolean | undefined {
  if (typeof packet.onGround === "boolean") return packet.onGround;
  const flags = packet.flags;
  if (typeof flags === "boolean") return flags;
  if (typeof flags === "number") return (flags & 1) !== 0;
  if (
    flags &&
    typeof flags === "object" &&
    typeof (flags as Record<string, unknown>).onGround === "boolean"
  ) {
    return (flags as Record<string, unknown>).onGround as boolean;
  }
  return undefined;
}

function readFlag(packet: Record<string, unknown>, flag: string, bit: number): boolean {
  const flags = packet.flags;
  if (flags && typeof flags === "object" && !Array.isArray(flags)) {
    return (flags as Record<string, unknown>)[flag] === true;
  }
  if (typeof flags === "number") return (flags & bit) !== 0;
  return false;
}

function stateFromObserver(observer: SessionObserver): MotionState | null {
  const entity = observer.bot?.entity as Record<string, any> | undefined;
  const position = entity?.position as Record<string, unknown> | undefined;
  if (!position || !finite(position.x) || !finite(position.y) || !finite(position.z)) {
    return null;
  }
  return {
    x: position.x,
    y: position.y,
    z: position.z,
    yaw: finite(entity?.yaw) ? entity.yaw : 0,
    pitch: finite(entity?.pitch) ? entity.pitch : 0,
    onGround: entity?.onGround === true,
  };
}

/**
 * Drives a proxied Minecraft client session through the proxy: Cheese sends
 * trusted play packets to the server, mirrors authoritative state back to the
 * real client with synthetic server updates, and suppresses conflicting client
 * movement/look packets while Cheese owns movement.
 */
export class SessionController {
  private readonly observer: SessionObserver;
  private readonly bot: MineflayerBot;
  private readonly data: ReturnType<typeof loadVersionData>;
  private readonly versionName: string;
  private readonly now: () => number;
  private readonly sendServerPacket: SessionControllerOptions["sendServerPacket"];
  private readonly sendClientPacket: SessionControllerOptions["sendClientPacket"];
  private readonly sendChat: SessionControllerOptions["sendChat"];
  private state: MotionState;
  private controls = new Set<BotControlName>();
  private controlTimers = new Map<BotControlName, ReturnType<typeof setTimeout>>();
  private navigation: BotNavigationSnapshot = createIdleNavigation();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private path: Point3[] = [];
  private pathIndex = 0;
  private lastFollowPathAt = 0;
  private activeMovements: Movements | null = null;
  private navigationSprint = false;
  private hasPosition = false;
  private readonly fieldCache = new Map<string, PacketFieldInfo[]>();
  private pendingWalk: {
    token: number;
    resolve: (result: BotWalkResult) => void;
    reject: (error: unknown) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private navigationToken = 0;
  private nextSyntheticTeleportId = SYNTHETIC_TELEPORT_START;
  private syntheticTeleportIds = new Set<number>();
  private pendingSyncUntil: number | null = null;
  private windowStateId = -1;
  private nextActionId = 1;
  private verticalVelocity = 0;
  private groundY: number | null = null;
  private disposed = false;
  private readonly itemFactory: (registry: unknown) => any;

  constructor(options: SessionControllerOptions) {
    const bot = options.observer.bot;
    if (!bot) {
      throw new BotError(
        "session_render_unavailable",
        "Session renderer is unavailable",
        "Cheese could not attach the session controller.",
      );
    }
    this.observer = options.observer;
    this.bot = bot;
    this.data = loadVersionData(options.version);
    this.versionName = this.data.version.minecraftVersion ?? options.version;
    this.now = options.now;
    this.sendServerPacket = options.sendServerPacket;
    this.sendClientPacket = options.sendClientPacket;
    this.sendChat = options.sendChat;
    const initial = stateFromObserver(options.observer);
    this.hasPosition = initial !== null;
    this.state = initial ?? {
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      pitch: 0,
      onGround: false,
    };
    this.groundY = this.state.onGround ? this.state.y : null;
    this.itemFactory = requireMineflayerDependency<(registry: unknown) => any>("prismarine-item");
    this.ensurePathfinder();
  }

  private ensurePathfinder(): void {
    try {
      if (!this.bot.pathfinder && typeof this.bot.loadPlugin === "function") {
        this.bot.loadPlugin(pathfinder);
      }
    } catch {
      // Pathfinding errors are reported when a navigation action is requested.
    }
  }

  private ensureUsable(): void {
    if (this.disposed) {
      throw new BotError(
        "session_not_active",
        "No active Minecraft session",
        "The proxied Minecraft session is no longer active.",
      );
    }
  }

  private requirePosition(): MotionState {
    this.ensureUsable();
    if (
      !this.hasPosition ||
      !Number.isFinite(this.state.x) ||
      !Number.isFinite(this.state.y) ||
      !Number.isFinite(this.state.z)
    ) {
      throw new BotError(
        "session_state_unavailable",
        "Position unavailable",
        "The proxied session has no position yet.",
      );
    }
    return this.state;
  }

  getControls(): BotControlName[] {
    return [...this.controls].sort();
  }

  getNavigationState(): BotNavigationSnapshot {
    return {
      ...structuredClone(this.navigation),
      distance: this.goalDistance(this.navigation.goal),
    };
  }

  getPosition(): Point3 {
    const state = this.state;
    return { x: state.x, y: state.y, z: state.z };
  }

  chat(messageInput: string, whisperTo?: string): { message: string; whisperTo: string | null } {
    this.ensureUsable();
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
    const text = whisper ? `/tell ${whisper} ${message}` : message;
    if (text.length > 256) {
      throw new BotError(
        "invalid_chat_message",
        "Message is too long",
        "Minecraft chat messages and commands are limited to 256 characters.",
      );
    }
    if (text.startsWith("/") && !text.slice(1).trim()) {
      throw new BotError(
        "invalid_chat_message",
        "Command is empty",
        "Enter a command after / or send a chat message instead.",
      );
    }
    const result = this.sendChat(text);
    if (!result.ok) {
      throw new BotError(
        "session_send_failed",
        "Could not send chat",
        result.reason || "Cheese could not send the chat packet to the server.",
      );
    }
    return { message, whisperTo: whisper };
  }

  async look(input: BotLookInput): Promise<{
    yawRadians: number;
    pitchRadians: number;
    yawDegrees: number;
    pitchDegrees: number;
  }> {
    const state = this.requirePosition();
    let yaw = state.yaw;
    let pitch = state.pitch;
    if (input.lookAt) {
      const eyeHeight = toFiniteNumber(
        (this.bot.entity as Record<string, unknown> | undefined)?.eyeHeight,
        1.62,
      );
      const deltaX = input.lookAt.x - state.x;
      const deltaY = input.lookAt.y - (state.y + eyeHeight);
      const deltaZ = input.lookAt.z - state.z;
      if (deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ < 1e-12) {
        throw new BotError(
          "invalid_look_target",
          "Invalid look target",
          "The look target is at the player's eyes.",
        );
      }
      yaw = Math.atan2(-deltaX, -deltaZ);
      pitch = Math.atan2(deltaY, Math.hypot(deltaX, deltaZ));
    } else {
      if (input.yawDegrees !== undefined) yaw = (input.yawDegrees * Math.PI) / 180;
      if (input.pitchDegrees !== undefined) pitch = (input.pitchDegrees * Math.PI) / 180;
    }
    yaw = normalizeAngle(yaw);
    pitch = clamp(pitch, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
    this.state.yaw = yaw;
    this.state.pitch = pitch;
    this.sendServerState("look");
    this.sendClientPositionSync();
    this.syncObservedEntity();
    return {
      yawRadians: yaw,
      pitchRadians: pitch,
      yawDegrees: roundDegrees(yaw),
      pitchDegrees: roundDegrees(pitch),
    };
  }

  setControl(controlInput: string, state: boolean, durationMs?: number): BotControlName[] {
    this.ensureUsable();
    if (!(BOT_CONTROL_NAMES as readonly string[]).includes(controlInput)) {
      throw new BotError(
        "invalid_control",
        "Unknown movement control",
        `Control “${controlInput}” is not one of ${BOT_CONTROL_NAMES.join(", ")}.`,
      );
    }
    const control = controlInput as BotControlName;
    if (this.isNavigating()) this.stopNavigation();
    this.sendControlAction(control, state);
    const existingTimer = this.controlTimers.get(control);
    if (existingTimer) clearTimeout(existingTimer);
    this.controlTimers.delete(control);
    if (state) {
      this.controls.add(control);
      if (control === "jump" && this.state.onGround) {
        this.verticalVelocity = JUMP_VELOCITY;
        this.groundY = this.state.y;
        this.state.onGround = false;
      }
      if (durationMs !== undefined && durationMs > 0) {
        const timer = setTimeout(() => {
          this.controlTimers.delete(control);
          if (!this.controls.has(control)) return;
          this.controls.delete(control);
          this.sendControlAction(control, false);
          this.ensureTicker();
          this.syncObservedEntity();
        }, durationMs);
        timer.unref?.();
        this.controlTimers.set(control, timer);
      }
    } else {
      this.controls.delete(control);
    }
    this.ensureTicker();
    this.syncObservedEntity();
    return this.getControls();
  }

  private sendControlAction(control: BotControlName, state: boolean): void {
    if (control !== "sprint" && control !== "sneak") return;
    const entityId = finite(this.bot.entity?.id) ? Math.trunc(this.bot.entity.id) : 0;
    try {
      if (control === "sneak" && supportsFeature(this.versionName, "newPlayerInputPacket")) {
        this.sendServerPacket("player_input", { inputs: { shift: state } });
        return;
      }
      this.sendServerPacket("entity_action", {
        entityId,
        actionId:
          control === "sprint"
            ? state
              ? "start_sprinting"
              : "stop_sprinting"
            : state
              ? "start_sneaking"
              : "stop_sneaking",
        jumpBoost: 0,
      });
    } catch {
      // The authoritative movement packets still work without action flags.
    }
  }

  async walkTo(input: BotWalkInput): Promise<BotWalkResult> {
    this.requirePosition();
    if (
      !Number.isFinite(input.x) ||
      !Number.isFinite(input.y) ||
      !Number.isFinite(input.z) ||
      !Number.isFinite(input.range) ||
      input.range < 0
    ) {
      throw new BotError(
        "invalid_walk_target",
        "Invalid walk target",
        "Coordinates and range must be finite numbers, and range cannot be negative.",
      );
    }
    this.cancelPendingWalk(
      new BotError(
        "navigation_replaced",
        "Navigation replaced",
        "A newer movement command replaced the active walk.",
      ),
    );
    this.clearControls();
    this.navigationSprint = input.sprint;
    const startedAt = this.now();
    const goal: BotNavigationGoal = {
      kind: "near",
      x: input.x,
      y: input.y,
      z: input.z,
      range: input.range,
    };
    this.navigation = {
      status: "walking",
      goal,
      startedAt,
      updatedAt: startedAt,
      pathStatus: null,
      pathLength: null,
      distance: null,
      error: null,
    };
    this.path = [];
    this.pathIndex = 0;
    this.lastFollowPathAt = 0;
    this.activeMovements = createBotMovements(this.bot, input);
    const goalInstance = new goals.GoalNear(input.x, input.y, input.z, input.range);
    if (this.goalDistance(goal) !== null && (this.goalDistance(goal) ?? Infinity) <= input.range) {
      this.navigation = {
        ...this.navigation,
        status: "arrived",
        updatedAt: this.now(),
        pathStatus: "success",
        pathLength: 0,
        error: null,
      };
      return {
        arrived: true,
        timedOut: false,
        stopped: false,
        navigation: this.getNavigationState(),
      };
    }
    try {
      this.applyComputedPath(this.computePath(goalInstance));
    } catch (error) {
      this.navigation = {
        ...this.navigation,
        status: "error",
        updatedAt: this.now(),
        error: humanizeError(error),
      };
      throw error;
    }
    const token = ++this.navigationToken;
    if (!input.wait) {
      this.ensureTicker();
      return {
        arrived: false,
        timedOut: false,
        stopped: false,
        navigation: this.getNavigationState(),
      };
    }
    const timeoutMs = Math.max(100, input.timeoutMs);
    const promise = new Promise<BotWalkResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingWalk?.token !== token) return;
        const pending = this.pendingWalk;
        this.pendingWalk = null;
        this.stopInternal();
        pending.resolve({
          arrived: false,
          timedOut: true,
          stopped: false,
          navigation: this.getNavigationState(),
        });
      }, timeoutMs);
      timer.unref?.();
      this.pendingWalk = { token, resolve, reject, timer };
    });
    this.ensureTicker();
    return promise;
  }

  private computePath(goal: InstanceType<typeof goals.Goal>): {
    status: BotNavigationPathStatus;
    path: Point3[];
  } {
    const finder = this.bot.pathfinder as Record<string, any> | undefined;
    const movements = this.activeMovements;
    if (!finder || typeof finder.getPathTo !== "function" || !movements) {
      throw new BotError(
        "session_navigation_unavailable",
        "Pathfinding is unavailable",
        "Pathfinding is unavailable for this proxied session.",
        "Use bot_look and bot_control for simple straight-line movement.",
      );
    }
    this.syncObservedEntity();
    let result: Record<string, any>;
    try {
      result = finder.getPathTo(movements, goal, 8000) as Record<string, any>;
    } catch (error) {
      throw new BotError(
        "session_navigation_unavailable",
        "Pathfinding failed",
        humanizeError(error),
      );
    }
    const status: BotNavigationPathStatus =
      result?.status === "success" ||
      result?.status === "partial" ||
      result?.status === "noPath" ||
      result?.status === "timeout"
        ? result.status
        : "noPath";
    if (status === "noPath" || status === "timeout") {
      const timedOut = status === "timeout";
      const message = timedOut
        ? "Path search timed out before finding a route."
        : "No path to the goal was found.";
      throw new BotError(
        timedOut ? "path_timeout" : "no_path",
        timedOut ? "Path search timed out" : "No path to the goal",
        message,
        "Move closer, pick a reachable point, or set allow_dig: true if the target is enclosed.",
      );
    }
    const path = Array.isArray(result?.path)
      ? result.path
          .map((node: Record<string, unknown>) => ({
            x: Number(node.x),
            y: Number(node.y),
            z: Number(node.z),
          }))
          .filter((node: Point3) => finite(node.x) && finite(node.y) && finite(node.z))
      : [];
    return { status, path };
  }

  private applyComputedPath(computed: { status: BotNavigationPathStatus; path: Point3[] }): void {
    this.path = computed.path;
    this.pathIndex = 0;
    this.navigation = {
      ...this.navigation,
      pathStatus: computed.status,
      pathLength: computed.path.length,
      updatedAt: this.now(),
    };
  }

  follow(input: BotFollowInput): BotFollowResult {
    this.requirePosition();
    if (!Number.isFinite(input.range) || input.range < 0) {
      throw new BotError(
        "invalid_follow_range",
        "Invalid follow range",
        "Range must be a finite number of blocks, zero or greater.",
      );
    }
    const target = resolveFollowTarget(this.bot, input, "session");
    this.cancelPendingWalk(
      new BotError(
        "navigation_replaced",
        "Navigation replaced",
        "A newer movement command replaced the active walk.",
      ),
    );
    this.clearControls();
    this.navigationSprint = input.sprint;
    const startedAt = this.now();
    this.activeMovements = createBotMovements(this.bot, input);
    this.path = [];
    this.pathIndex = 0;
    this.lastFollowPathAt = 0;
    this.navigation = {
      status: "following",
      goal: {
        kind: "follow",
        username: target.username,
        entityId: target.entityId,
        range: input.range,
      },
      startedAt,
      updatedAt: startedAt,
      pathStatus: null,
      pathLength: null,
      distance: null,
      error: null,
    };
    this.ensureTicker();
    return {
      target: { username: target.username, entityId: target.entityId },
      navigation: this.getNavigationState(),
    };
  }

  stopNavigation(): BotStopResult {
    this.ensureUsable();
    const active = this.isNavigating();
    this.path = [];
    this.pathIndex = 0;
    this.clearControls();
    if (!active) {
      this.updateTicker();
      return { stopped: false, navigation: this.getNavigationState() };
    }
    this.navigation = {
      ...this.navigation,
      status: "stopped",
      updatedAt: this.now(),
      pathLength: 0,
      error: null,
    };
    this.settlePendingWalk({ arrived: false, timedOut: false, stopped: true });
    this.updateTicker();
    return { stopped: true, navigation: this.getNavigationState() };
  }

  private stopInternal(): void {
    this.path = [];
    this.pathIndex = 0;
    if (this.isNavigating()) {
      this.navigation = {
        ...this.navigation,
        status: "stopped",
        updatedAt: this.now(),
        pathLength: 0,
        error: null,
      };
    }
    this.updateTicker();
  }

  private isNavigating(): boolean {
    return this.navigation.status === "walking" || this.navigation.status === "following";
  }

  private clearControls(): void {
    for (const timer of this.controlTimers.values()) clearTimeout(timer);
    this.controlTimers.clear();
    for (const control of this.controls) {
      this.sendControlAction(control, false);
    }
    this.controls.clear();
  }

  private cancelPendingWalk(error: unknown): void {
    const pending = this.pendingWalk;
    if (!pending) return;
    this.pendingWalk = null;
    clearTimeout(pending.timer);
    pending.reject(error);
  }

  private settlePendingWalk(result: Omit<BotWalkResult, "navigation">): void {
    const pending = this.pendingWalk;
    if (!pending) return;
    this.pendingWalk = null;
    clearTimeout(pending.timer);
    pending.resolve({ ...result, navigation: this.getNavigationState() });
  }

  private goalDistance(goal: BotNavigationGoal | null): number | null {
    if (!goal) return null;
    if (!finite(this.state.x) || !finite(this.state.y) || !finite(this.state.z)) return null;
    const position: Point3 = { x: this.state.x, y: this.state.y, z: this.state.z };
    if (goal.kind === "near") {
      return distanceBetween(position, { x: goal.x, y: goal.y, z: goal.z });
    }
    const target = this.bot.entities?.[goal.entityId]?.position as
      | Record<string, unknown>
      | undefined;
    if (!target || !finite(target.x) || !finite(target.y) || !finite(target.z)) return null;
    return distanceBetween(position, { x: target.x, y: target.y, z: target.z });
  }

  private ensureTicker(): void {
    if (this.disposed) return;
    if (!this.tickTimer && (this.controls.size > 0 || this.isNavigating())) {
      this.tickTimer = setInterval(() => this.tick(), TICK_MS);
      this.tickTimer.unref?.();
    }
  }

  private updateTicker(): void {
    if (this.controls.size === 0 && !this.isNavigating()) {
      if (this.tickTimer) {
        clearInterval(this.tickTimer);
        this.tickTimer = null;
      }
      return;
    }
    this.ensureTicker();
  }

  private tick(): void {
    if (this.disposed || this.finished()) {
      this.clearControls();
      this.stopInternal();
      return;
    }
    if (this.isNavigating()) {
      try {
        this.tickNavigation();
      } catch (error) {
        this.handleNavigationFailure(error);
      }
      return;
    }
    if (this.controls.size > 0) {
      try {
        this.tickControls();
      } catch (error) {
        this.clearControls();
        this.navigation = {
          ...this.navigation,
          status: "error",
          updatedAt: this.now(),
          error: humanizeError(error),
        };
        this.updateTicker();
      }
      return;
    }
    this.updateTicker();
  }

  private finished(): boolean {
    return (this.bot as Record<string, unknown>).ended === true || !this.bot.entity;
  }

  private tickNavigation(): void {
    const goal = this.navigation.goal;
    if (!goal) {
      this.stopInternal();
      return;
    }
    if (goal.kind === "follow") {
      const entity = this.bot.entities?.[goal.entityId];
      if (!entity) {
        this.navigation = {
          ...this.navigation,
          status: "stopped",
          updatedAt: this.now(),
          pathLength: 0,
          error: "Follow target is no longer visible.",
        };
        this.stopInternal();
        return;
      }
      const now = this.now();
      if (now - this.lastFollowPathAt >= FOLLOW_REPATH_MS) {
        this.lastFollowPathAt = now;
        const computed = this.computePath(new goals.GoalFollow(entity, goal.range));
        this.applyComputedPath(computed);
        if (this.path.length === 0) {
          const distance = this.goalDistance(goal);
          if (distance !== null && distance <= goal.range) {
            this.navigation = { ...this.navigation, updatedAt: now };
            return;
          }
          this.handleNavigationFailure(
            new BotError(
              "no_path",
              "No path to the goal",
              "No path to the follow target was found.",
            ),
          );
          return;
        }
      }
      if (this.pathIndex >= this.path.length) return;
    } else if (this.pathIndex >= this.path.length) {
      const distance = this.goalDistance(goal);
      if (distance === null || distance > goal.range) {
        this.handleNavigationFailure(
          new BotError("no_path", "No path to the goal", "No path to the destination was found."),
        );
        return;
      }
      this.completeWalk();
      return;
    }

    const moved = this.advanceAlongPath();
    if (!moved && this.pathIndex >= this.path.length) {
      if (goal.kind === "near") this.completeWalk();
      return;
    }
    if (!moved) return;
    const distance = this.goalDistance(goal);
    this.navigation = {
      ...this.navigation,
      updatedAt: this.now(),
      pathLength: Math.max(0, this.path.length - this.pathIndex),
      distance,
    };
    if (goal.kind === "near" && distance !== null && distance <= goal.range) {
      this.completeWalk();
      return;
    }
    this.sendServerState("position_look");
    this.sendClientPositionSync();
  }

  private completeWalk(): void {
    this.navigation = {
      ...this.navigation,
      status: "arrived",
      updatedAt: this.now(),
      pathStatus: "success",
      pathLength: 0,
      error: null,
    };
    this.settlePendingWalk({ arrived: true, timedOut: false, stopped: false });
    this.updateTicker();
  }

  private advanceAlongPath(): boolean {
    const sprint = this.navigationSprint && !this.controls.has("sneak");
    const stepTotal = (sprint ? SPRINT_SPEED : WALK_SPEED) * (TICK_MS / 1000);
    const before = { x: this.state.x, y: this.state.y, z: this.state.z };
    let remaining = stepTotal;
    let guard = 0;
    while (remaining > 0 && this.pathIndex < this.path.length && guard < 8) {
      guard += 1;
      const node = this.path[this.pathIndex]!;
      const dx = node.x - this.state.x;
      const dz = node.z - this.state.z;
      const dy = node.y - this.state.y;
      const horizontal = Math.hypot(dx, dz);
      if (horizontal <= 0.001) {
        this.state.x = node.x;
        this.state.z = node.z;
        this.state.y = node.y;
        this.pathIndex += 1;
        continue;
      }
      let reachedHorizontal = false;
      if (horizontal <= remaining) {
        this.state.x = node.x;
        this.state.z = node.z;
        reachedHorizontal = true;
        remaining -= horizontal;
      } else {
        const fraction = remaining / horizontal;
        this.state.x += dx * fraction;
        this.state.z += dz * fraction;
        remaining = 0;
      }
      const verticalStep = Math.min(Math.abs(dy), Math.max(0.2, stepTotal * 0.5));
      if (Math.abs(dy) <= verticalStep) {
        this.state.y = node.y;
      } else {
        this.state.y += Math.sign(dy) * verticalStep;
      }
      if (reachedHorizontal && Math.abs(node.y - this.state.y) <= 0.001) {
        this.state.x = node.x;
        this.state.y = node.y;
        this.state.z = node.z;
        this.pathIndex += 1;
      }
      this.state.yaw = Math.atan2(-dx, -dz);
      break;
    }
    this.state.onGround = true;
    this.groundY = this.state.y;
    this.verticalVelocity = 0;
    return (
      Math.abs(this.state.x - before.x) > 1e-6 ||
      Math.abs(this.state.y - before.y) > 1e-6 ||
      Math.abs(this.state.z - before.z) > 1e-6
    );
  }

  private tickControls(): void {
    const yaw = this.state.yaw;
    const forward = (this.controls.has("forward") ? 1 : 0) - (this.controls.has("back") ? 1 : 0);
    const strafe = (this.controls.has("right") ? 1 : 0) - (this.controls.has("left") ? 1 : 0);
    const sneaking = this.controls.has("sneak");
    const sprinting = this.controls.has("sprint") && forward > 0 && !sneaking;
    const speed = sneaking ? SNEAK_SPEED : sprinting ? SPRINT_SPEED : WALK_SPEED;
    const dt = TICK_MS / 1000;
    let inputLength = Math.hypot(forward, strafe);
    const before = { x: this.state.x, y: this.state.y, z: this.state.z };
    if (inputLength > 0) {
      if (inputLength > 1) inputLength = 1;
      const scale = (speed * dt * inputLength) / Math.hypot(forward, strafe);
      const forwardX = -Math.sin(yaw);
      const forwardZ = -Math.cos(yaw);
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      this.state.x += (forward * forwardX + strafe * rightX) * scale;
      this.state.z += (forward * forwardZ + strafe * rightZ) * scale;
    }
    if (!this.state.onGround) {
      this.verticalVelocity -= GRAVITY * dt;
      this.state.y += this.verticalVelocity * dt;
      const floor = this.groundY ?? this.state.y;
      if (this.state.y <= floor) {
        this.state.y = floor;
        this.verticalVelocity = 0;
        this.state.onGround = true;
      }
    } else if (this.controls.has("jump")) {
      this.groundY = this.state.y;
      this.verticalVelocity = JUMP_VELOCITY;
      this.state.onGround = false;
    } else if (this.groundY === null) {
      this.groundY = this.state.y;
    }
    const moved =
      Math.abs(this.state.x - before.x) > 1e-6 ||
      Math.abs(this.state.y - before.y) > 1e-6 ||
      Math.abs(this.state.z - before.z) > 1e-6;
    if (!moved) return;
    this.sendServerState("position_look");
    this.sendClientPositionSync();
  }

  private handleNavigationFailure(error: unknown): void {
    const message = humanizeError(error);
    this.path = [];
    this.pathIndex = 0;
    this.navigation = {
      ...this.navigation,
      status: "error",
      updatedAt: this.now(),
      error: message,
    };
    const pending = this.pendingWalk;
    if (pending) {
      this.pendingWalk = null;
      clearTimeout(pending.timer);
      pending.reject(
        error instanceof BotError
          ? error
          : new BotError("navigation_failed", "Navigation failed", message),
      );
    }
    this.updateTicker();
  }

  private sendServerState(kind: "position" | "position_look" | "look" | "flying"): void {
    const params = this.buildServerMovementParams(kind);
    const result = this.sendServerPacket(kind, params);
    if (!result.ok) {
      throw new BotError(
        "session_send_failed",
        "Could not update session movement",
        result.reason || "Cheese could not send the movement packet to the server.",
      );
    }
    this.syncObservedEntity();
  }

  private fieldsFor(direction: "toClient" | "toServer", name: string): PacketFieldInfo[] {
    const key = `${direction}:${name}`;
    const cached = this.fieldCache.get(key);
    if (cached) return cached;
    const fields = fieldInfos(this.data, "play", direction, name);
    this.fieldCache.set(key, fields);
    return fields;
  }

  private buildServerMovementParams(
    kind: "position" | "position_look" | "look" | "flying",
  ): Record<string, unknown> {
    const fields = this.fieldsFor("toServer", kind);
    const params: Record<string, unknown> = {};
    const names = fields.length > 0 ? fields : fallbackServerFields(kind);
    for (const field of names) {
      switch (field.name) {
        case "x":
          params.x = this.state.x;
          break;
        case "y":
          params.y = this.state.y;
          break;
        case "z":
          params.z = this.state.z;
          break;
        case "yaw":
          params.yaw = toNotchianYaw(this.state.yaw);
          break;
        case "pitch":
          params.pitch = toNotchianPitch(this.state.pitch);
          break;
        case "onGround":
          params.onGround = this.state.onGround;
          break;
        case "flags":
          params.flags = typeIncludes(field.type, "MovementFlags")
            ? { onGround: this.state.onGround }
            : this.state.onGround
              ? 1
              : 0;
          break;
        default:
          break;
      }
    }
    return params;
  }

  private sendClientPositionSync(): void {
    if (this.disposed) return;
    const id = this.nextSyntheticTeleportId;
    this.nextSyntheticTeleportId = (this.nextSyntheticTeleportId + 1) >>> 0;
    if (this.nextSyntheticTeleportId < SYNTHETIC_TELEPORT_START) {
      this.nextSyntheticTeleportId = SYNTHETIC_TELEPORT_START;
    }
    this.syntheticTeleportIds.add(id);
    while (this.syntheticTeleportIds.size > 128) {
      const oldest = this.syntheticTeleportIds.values().next().value;
      if (oldest === undefined) break;
      this.syntheticTeleportIds.delete(oldest);
    }
    const fields = this.fieldsFor("toClient", "position");
    const params: Record<string, unknown> = {};
    const names = fields.length > 0 ? fields : fallbackClientPositionFields();
    for (const field of names) {
      switch (field.name) {
        case "teleportId":
        case "teleport_id":
          params[field.name] = id;
          break;
        case "x":
          params.x = this.state.x;
          break;
        case "y":
          params.y = this.state.y;
          break;
        case "z":
          params.z = this.state.z;
          break;
        case "dx":
        case "dy":
        case "dz":
          params[field.name] = 0;
          break;
        case "yaw":
          params.yaw = toNotchianYaw(this.state.yaw);
          break;
        case "pitch":
          params.pitch = toNotchianPitch(this.state.pitch);
          break;
        case "flags":
          params.flags = typeIncludes(field.type, "PositionUpdateRelatives") ? {} : 0;
          break;
        default:
          break;
      }
    }
    const result = this.sendClientPacket("position", params);
    if (result.ok) {
      this.pendingSyncUntil = this.now() + 1000;
    }
    this.syncObservedEntity();
  }

  private syncObservedEntity(): void {
    const entity = this.bot.entity as Record<string, any> | undefined;
    if (!entity) return;
    if (!entity.position || typeof entity.position.set !== "function") {
      entity.position = new Vec3(this.state.x, this.state.y, this.state.z);
    } else {
      entity.position.set(this.state.x, this.state.y, this.state.z);
    }
    entity.yaw = this.state.yaw;
    entity.pitch = this.state.pitch;
    entity.onGround = this.state.onGround;
  }

  private isMovementLocked(): boolean {
    return (
      this.isNavigating() ||
      this.controls.size > 0 ||
      (this.pendingSyncUntil !== null && this.now() < this.pendingSyncUntil)
    );
  }

  private parseClientMotion(input: LocalPlayPacketInput): ParsedClientMotion | null {
    const name = input.name;
    if (name !== "position" && name !== "position_look" && name !== "look" && name !== "flying") {
      return null;
    }
    const packet = input.data as Record<string, unknown>;
    const next: MotionState = { ...this.state };
    let hasPosition = false;
    let hasLook = false;
    if (name === "position" || name === "position_look") {
      if (finite(packet.x) && finite(packet.y) && finite(packet.z)) {
        next.x = packet.x;
        next.y = packet.y;
        next.z = packet.z;
        hasPosition = true;
      }
    }
    if (name === "position_look" || name === "look") {
      if (finite(packet.yaw) && finite(packet.pitch)) {
        next.yaw = normalizeAngle(fromNotchianYaw(packet.yaw));
        next.pitch = fromNotchianPitch(packet.pitch);
        hasLook = true;
      }
    }
    const onGround = readOnGround(packet);
    if (onGround !== undefined) next.onGround = onGround;
    return { state: next, hasPosition, hasLook };
  }

  private matchesAuthoritative(candidate: ParsedClientMotion): boolean {
    if (candidate.hasPosition) {
      const delta = Math.hypot(
        candidate.state.x - this.state.x,
        candidate.state.y - this.state.y,
        candidate.state.z - this.state.z,
      );
      if (delta > POSITION_TOLERANCE) return false;
    }
    if (candidate.hasLook) {
      if (angleDifference(candidate.state.yaw, this.state.yaw) > LOOK_TOLERANCE) return false;
      if (Math.abs(candidate.state.pitch - this.state.pitch) > LOOK_TOLERANCE) return false;
    }
    return true;
  }

  /** Decide whether a local client play packet should be forwarded. */
  filterClientPlayPacket(input: LocalPlayPacketInput): LocalPlayPacketDecision {
    if (this.disposed) return { action: "allow" };
    if (input.name === "teleport_confirm") {
      const packet = input.data as Record<string, unknown>;
      const id = finite(packet.teleportId)
        ? packet.teleportId
        : finite(packet.teleport_id)
          ? packet.teleport_id
          : null;
      if (id !== null && this.syntheticTeleportIds.delete(id)) {
        return { action: "drop" };
      }
      return { action: "allow" };
    }
    if (
      (input.name === "player_input" || input.name === "entity_action") &&
      (this.controls.has("sneak") || this.controls.has("sprint"))
    ) {
      return { action: "drop" };
    }
    const candidate = this.parseClientMotion(input);
    if (!candidate) return { action: "allow" };
    const locked = this.isMovementLocked();
    if (locked && !this.matchesAuthoritative(candidate)) {
      return { action: "drop" };
    }
    if (
      this.pendingSyncUntil !== null &&
      (candidate.hasPosition || candidate.hasLook) &&
      this.matchesAuthoritative(candidate)
    ) {
      this.pendingSyncUntil = null;
    }
    return { action: "allow" };
  }

  /** Track server/client state that matters to session control. */
  observePacket(record: ObservedPlayPacket): void {
    if (this.disposed || record.state !== "play") return;
    if (record.direction === "outgoing") {
      const candidate = this.parseClientMotion({
        version: record.name,
        name: record.name,
        data: record.data,
        raw: Buffer.alloc(0),
        timestamp: this.now(),
      });
      if (candidate && (candidate.hasPosition || candidate.hasLook)) {
        this.state = candidate.state;
        this.hasPosition = true;
        if (this.state.onGround) this.groundY = this.state.y;
        this.syncObservedEntity();
      }
      return;
    }
    if (record.direction === "incoming") {
      const packet = record.data as Record<string, unknown> | undefined;
      if (!packet || typeof packet !== "object") return;
      if (record.name === "position") {
        this.applyClientboundPosition(packet);
        return;
      }
      if (record.name === "player_rotation") {
        if (finite(packet.yaw)) this.state.yaw = normalizeAngle(fromNotchianYaw(packet.yaw));
        if (finite(packet.pitch)) this.state.pitch = fromNotchianPitch(packet.pitch);
        this.syncObservedEntity();
        return;
      }
      if (record.name === "window_items" || record.name === "set_slot") {
        if (finite(packet.stateId)) this.windowStateId = Math.trunc(packet.stateId);
        return;
      }
      if (record.name === "login" || record.name === "respawn") {
        const synced = stateFromObserver(this.observer);
        if (synced) {
          this.state = synced;
          this.hasPosition = true;
          this.groundY = synced.onGround ? synced.y : null;
        }
      }
      return;
    }
  }

  private applyClientboundPosition(packet: Record<string, unknown>): void {
    const relativeX = readFlag(packet, "x", 1);
    const relativeY = readFlag(packet, "y", 2);
    const relativeZ = readFlag(packet, "z", 4);
    const relativeYaw = readFlag(packet, "yaw", 8);
    const relativePitch = readFlag(packet, "pitch", 16);
    if (finite(packet.x)) this.state.x = relativeX ? this.state.x + packet.x : packet.x;
    if (finite(packet.y)) this.state.y = relativeY ? this.state.y + packet.y : packet.y;
    if (finite(packet.z)) this.state.z = relativeZ ? this.state.z + packet.z : packet.z;
    if (finite(packet.x) || finite(packet.y) || finite(packet.z)) {
      this.hasPosition = true;
    }
    if (finite(packet.yaw)) {
      const yaw = relativeYaw ? toNotchianYaw(this.state.yaw) + packet.yaw : packet.yaw;
      this.state.yaw = normalizeAngle(fromNotchianYaw(yaw));
    }
    if (finite(packet.pitch)) {
      const pitch = relativePitch ? toNotchianPitch(this.state.pitch) + packet.pitch : packet.pitch;
      this.state.pitch = fromNotchianPitch(pitch);
    }
    if (this.state.onGround) this.groundY = this.state.y;
    this.syncObservedEntity();
  }

  private buildClickPacket(
    window: any,
    slot: number,
    mouseButton: number,
    mode: number,
  ): {
    name: string;
    params: Record<string, unknown>;
  } {
    const Item = this.itemFactory((this.bot as Record<string, unknown>).registry);
    const version = this.versionName;
    const click = {
      slot,
      mouseButton,
      mode,
      id: this.nextActionId++,
      windowId: window.id,
      item: slot === -999 ? null : window.slots[slot],
    };
    let changedSlots: Array<{ location: number; item: unknown }> = [];
    if (supportsFeature(version, "transactionPacketExists")) {
      changedSlots = [];
    } else if (typeof window.acceptClick === "function") {
      let indices: number[];
      if ([0, 3, 4].includes(mode)) {
        const accepted = window.acceptClick(click);
        indices = Array.isArray(accepted) ? accepted : [];
      } else {
        const before = JSON.parse(JSON.stringify(window.slots));
        window.acceptClick(click);
        indices = [];
        for (let index = 0; index < window.slots.length; index += 1) {
          if (JSON.stringify(before[index]) !== JSON.stringify(window.slots[index])) {
            indices.push(index);
          }
        }
      }
      changedSlots = indices.map((location) => ({
        location,
        item: typeof Item.toNotch === "function" ? Item.toNotch(window.slots[location]) : null,
      }));
    }
    if (supportsFeature(version, "stateIdUsed")) {
      return {
        name: "window_click",
        params: {
          windowId: window.id,
          stateId: this.windowStateId,
          slot,
          mouseButton,
          mode,
          changedSlots,
          cursorItem: Item.toNotch(window.selectedItem),
        },
      };
    }
    if (supportsFeature(version, "actionIdUsed")) {
      const emptyForQuickMove = supportsFeature(version, "quickMoveClickSendsEmptyItem");
      const item =
        mode === 2 || mode === 4 || (mode === 1 && emptyForQuickMove) ? null : click.item;
      return {
        name: "window_click",
        params: {
          windowId: window.id,
          slot,
          mouseButton,
          action: click.id,
          mode,
          item: Item.toNotch(item),
        },
      };
    }
    return {
      name: "window_click",
      params: {
        windowId: window.id,
        slot,
        mouseButton,
        mode,
        changedSlots,
        cursorItem: Item.toNotch(window.selectedItem),
      },
    };
  }

  clickSlot(
    slot: number,
    mouseButton: number,
    mode: number,
  ): {
    clicked: true;
    slot: number;
    mouseButton: number;
    mode: number;
    menu: BotWindowSnapshot | null;
  } {
    this.ensureUsable();
    const window = this.bot.currentWindow ?? this.bot.inventory;
    if (!window || typeof window !== "object") {
      throw new BotError(
        "session_window_unavailable",
        "Inventory unavailable",
        "The proxied session has no inventory or open window.",
      );
    }
    const packet = this.buildClickPacket(window, slot, mouseButton, mode);
    const result = this.sendServerPacket(packet.name, packet.params);
    if (!result.ok) {
      throw new BotError(
        "session_send_failed",
        "Could not click slot",
        result.reason || "Cheese could not send the slot click to the server.",
      );
    }
    return {
      clicked: true,
      slot,
      mouseButton,
      mode,
      menu: serializeWindow(this.bot.currentWindow),
    };
  }

  closeWindow(): { closed: boolean } {
    this.ensureUsable();
    const window = this.bot.currentWindow;
    if (!window) return { closed: false };
    const windowId = finite(window.id) ? window.id : 0;
    const closePacket = this.buildCloseWindowParams(windowId);
    const result = this.sendServerPacket("close_window", closePacket);
    if (!result.ok) {
      throw new BotError(
        "session_send_failed",
        "Could not close window",
        result.reason || "Cheese could not send the close window packet to the server.",
      );
    }
    this.sendClientPacket("close_window", closePacket);
    if (window && typeof window === "object") {
      this.bot.currentWindow = null;
    }
    return { closed: true };
  }

  private buildCloseWindowParams(windowId: number): Record<string, unknown> {
    const fields = this.fieldsFor("toClient", "close_window");
    const fieldName = fields[0]?.name ?? "windowId";
    return { [fieldName]: windowId };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    for (const timer of this.controlTimers.values()) clearTimeout(timer);
    this.controlTimers.clear();
    this.controls.clear();
    this.path = [];
    this.pathIndex = 0;
    this.cancelPendingWalk(
      new BotError("session_not_active", "Session ended", "The proxied Minecraft session ended."),
    );
  }
}

function fallbackServerFields(
  kind: "position" | "position_look" | "look" | "flying",
): PacketFieldInfo[] {
  if (kind === "position") {
    return [
      { name: "x", type: "f64" },
      { name: "y", type: "f64" },
      { name: "z", type: "f64" },
      { name: "onGround", type: "bool" },
    ];
  }
  if (kind === "position_look") {
    return [
      { name: "x", type: "f64" },
      { name: "y", type: "f64" },
      { name: "z", type: "f64" },
      { name: "yaw", type: "f32" },
      { name: "pitch", type: "f32" },
      { name: "onGround", type: "bool" },
    ];
  }
  if (kind === "look") {
    return [
      { name: "yaw", type: "f32" },
      { name: "pitch", type: "f32" },
      { name: "onGround", type: "bool" },
    ];
  }
  return [{ name: "onGround", type: "bool" }];
}

function fallbackClientPositionFields(): PacketFieldInfo[] {
  return [
    { name: "x", type: "f64" },
    { name: "y", type: "f64" },
    { name: "z", type: "f64" },
    { name: "yaw", type: "f32" },
    { name: "pitch", type: "f32" },
    { name: "flags", type: "i8" },
    { name: "teleportId", type: "varint" },
  ];
}
