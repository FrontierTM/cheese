import { goals, Movements, pathfinder } from "mineflayer-pathfinder";
import { toPoint } from "./botState";
import { BotError } from "./errors";
import type {
  BotFollowInput,
  BotFollowResult,
  BotNavigationGoal,
  BotNavigationPathStatus,
  BotNavigationSnapshot,
  BotStopResult,
  BotWalkInput,
  BotWalkResult,
  MineflayerBot,
  Point3,
} from "./types";

function createIdleNavigation(): BotNavigationSnapshot {
  return {
    status: "idle",
    goal: null,
    startedAt: null,
    updatedAt: null,
    pathStatus: null,
    pathLength: null,
    distance: null,
    error: null,
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function distanceBetween(left: Point3, right: Point3): number {
  return round2(Math.hypot(left.x - right.x, left.y - right.y, left.z - right.z));
}

/**
 * Mineflayer-pathfinder wrapper for one bot: computes obstacle-aware paths,
 * handles walk/follow goals, and reports navigation state for MCP and live UI.
 */
export class BotNavigator {
  private available = false;
  private unavailableReason = "Pathfinding is unavailable for this bot.";
  private navigation: BotNavigationSnapshot = createIdleNavigation();
  private readonly listeners: Array<[string, (...args: any[]) => void]> = [];
  private pending: {
    token: number;
    resolve: (result: BotWalkResult) => void;
    reject: (error: unknown) => void;
  } | null = null;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private token = 0;
  private followEntityId: number | null = null;

  constructor(
    private readonly bot: MineflayerBot,
    private readonly now: () => number,
    private readonly onNavigation: (snapshot: BotNavigationSnapshot) => void,
  ) {
    this.attach();
  }

  private attach(): void {
    const loadPlugin = this.bot.loadPlugin;
    if (typeof loadPlugin !== "function") {
      this.unavailableReason = "Pathfinding requires a real Mineflayer connection.";
      return;
    }
    try {
      if (!this.bot.pathfinder) loadPlugin.call(this.bot, pathfinder);
    } catch (error) {
      this.unavailableReason =
        error instanceof Error ? error.message : "Pathfinder plugin failed to register.";
      return;
    }
    // Mineflayer queues plugins until its inject_allowed event, so finish setup
    // once the plugin injects instead of assuming bot.pathfinder exists immediately.
    this.listen("inject_allowed", () => this.initializePathfinder());
    this.initializePathfinder();
  }

  private initializePathfinder(): void {
    if (this.available) return;
    const finder = this.bot.pathfinder;
    if (!finder || typeof finder.setGoal !== "function") {
      this.unavailableReason = "Pathfinder plugin did not initialize.";
      return;
    }
    try {
      finder.thinkTimeout = 8000;
      finder.tickTimeout = 30;
      finder.searchRadius = -1;
      this.listen("goal_reached", () => this.handleGoalReached());
      this.listen("path_update", (results: unknown) => this.handlePathUpdate(results));
      this.listen("path_reset", () => undefined);
      this.listen("path_stop", () => this.handlePathStop());
      this.listen("entityGone", (entity: unknown) => this.handleEntityGone(entity));
      this.available = true;
      this.unavailableReason = "Pathfinder plugin is still initializing.";
    } catch (error) {
      this.unavailableReason =
        error instanceof Error ? error.message : "Pathfinder plugin failed to initialize.";
      this.available = false;
    }
  }

  private listen(event: string, handler: (...args: any[]) => void): void {
    const on = this.bot.on;
    if (typeof on !== "function") return;
    on.call(this.bot, event, handler);
    this.listeners.push([event, handler]);
  }

  private ensureAvailable(): void {
    if (this.available && this.bot.pathfinder) return;
    throw new BotError(
      "bot_navigation_unavailable",
      "Pathfinding is unavailable",
      this.unavailableReason,
      "Use bot_look and bot_control for simple straight-line movement.",
    );
  }

  private currentPosition(): Point3 | null {
    return toPoint(this.bot.entity?.position);
  }

  private goalDistance(goal: BotNavigationGoal | null): number | null {
    if (!goal) return null;
    const position = this.currentPosition();
    if (!position) return null;
    if (goal.kind === "near") {
      return distanceBetween(position, { x: goal.x, y: goal.y, z: goal.z });
    }
    const entity = this.bot.entities?.[goal.entityId];
    const target = toPoint(entity?.position);
    return target ? distanceBetween(position, target) : null;
  }

  getSnapshot(): BotNavigationSnapshot {
    return {
      ...structuredClone(this.navigation),
      distance: this.goalDistance(this.navigation.goal),
    };
  }

  private setNavigation(patch: Partial<BotNavigationSnapshot>, notify: boolean): void {
    this.navigation = { ...this.navigation, ...patch };
    if (notify) this.onNavigation(this.getSnapshot());
  }

  private clearGoalSilently(): void {
    const finder = this.bot.pathfinder;
    if (!finder || typeof finder.setGoal !== "function") return;
    try {
      finder.setGoal(null);
    } catch {
      // The underlying connection may already be gone.
    }
  }

  private clearPendingTimer(): void {
    if (!this.pendingTimer) return;
    clearTimeout(this.pendingTimer);
    this.pendingTimer = null;
  }

  private settlePending(result: Omit<BotWalkResult, "navigation">, error?: unknown): void {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    this.clearPendingTimer();
    if (error !== undefined) {
      pending.reject(error);
      return;
    }
    pending.resolve({ ...result, navigation: this.getSnapshot() });
  }

  private cancelPendingForNewGoal(): void {
    if (!this.pending) return;
    this.settlePending(
      { arrived: false, timedOut: false, stopped: true },
      new BotError(
        "navigation_replaced",
        "Navigation replaced",
        "A newer movement command replaced the active walk.",
      ),
    );
  }

  private createMovements(input: {
    sprint: boolean;
    parkour: boolean;
    allowDig: boolean;
  }): Movements {
    const movements = new Movements(this.bot as never);
    movements.canDig = input.allowDig === true;
    movements.allow1by1towers = false;
    movements.allowParkour = input.parkour !== false;
    movements.allowSprinting = input.sprint !== false;
    movements.canOpenDoors = false;
    movements.dontCreateFlow = true;
    movements.dontMineUnderFallingBlock = true;
    movements.allowFreeMotion = false;
    return movements;
  }

  async walkTo(input: BotWalkInput): Promise<BotWalkResult> {
    this.ensureAvailable();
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
    if (!this.currentPosition()) {
      throw new BotError(
        "bot_state_unavailable",
        "Position unavailable",
        "The bot has no position yet.",
      );
    }

    this.cancelPendingForNewGoal();
    this.clearGoalSilently();
    const finder = this.bot.pathfinder;
    finder.setMovements(this.createMovements(input));
    const startedAt = this.now();
    const goal: BotNavigationGoal = {
      kind: "near",
      x: input.x,
      y: input.y,
      z: input.z,
      range: input.range,
    };
    this.followEntityId = null;
    this.setNavigation(
      {
        status: "walking",
        goal,
        startedAt,
        updatedAt: startedAt,
        pathStatus: null,
        pathLength: null,
        distance: null,
        error: null,
      },
      true,
    );

    const token = ++this.token;
    const goalInstance = new goals.GoalNear(input.x, input.y, input.z, input.range);
    if (!input.wait) {
      finder.setGoal(goalInstance);
      return {
        arrived: false,
        timedOut: false,
        stopped: false,
        navigation: this.getSnapshot(),
      };
    }

    const promise = new Promise<BotWalkResult>((resolve, reject) => {
      this.pending = { token, resolve, reject };
      this.pendingTimer = setTimeout(
        () => {
          if (this.pending?.token !== token) return;
          this.stopInternal();
          const pending = this.pending;
          if (pending?.token !== token) return;
          this.pending = null;
          this.pendingTimer = null;
          pending.resolve({
            arrived: false,
            timedOut: true,
            stopped: false,
            navigation: this.getSnapshot(),
          });
        },
        Math.max(100, input.timeoutMs),
      );
      this.pendingTimer.unref?.();
    });
    finder.setGoal(goalInstance);
    return promise;
  }

  follow(input: BotFollowInput): BotFollowResult {
    this.ensureAvailable();
    if (!Number.isFinite(input.range) || input.range < 0) {
      throw new BotError(
        "invalid_follow_range",
        "Invalid follow range",
        "Range must be a finite number of blocks, zero or greater.",
      );
    }
    const target = this.resolveFollowTarget(input);
    this.cancelPendingForNewGoal();
    this.clearGoalSilently();
    const finder = this.bot.pathfinder;
    finder.setMovements(this.createMovements(input));
    const startedAt = this.now();
    this.followEntityId = target.entityId;
    this.setNavigation(
      {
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
      },
      true,
    );
    finder.setGoal(new goals.GoalFollow(target.entity, input.range), true);
    return {
      target: { username: target.username, entityId: target.entityId },
      navigation: this.getSnapshot(),
    };
  }

  private resolveFollowTarget(input: BotFollowInput): {
    entity: any;
    username: string | null;
    entityId: number;
  } {
    const selfId = this.bot.entity?.id;
    const wanted = input.username?.trim() ?? "";
    if (wanted) {
      const players =
        this.bot.players && typeof this.bot.players === "object" ? this.bot.players : {};
      const player = Object.values(players).find(
        (entry): entry is { username: string; entity?: any } =>
          Boolean(entry) &&
          typeof entry === "object" &&
          typeof (entry as { username?: unknown }).username === "string" &&
          (entry as { username: string }).username.toLowerCase() === wanted.toLowerCase(),
      );
      if (!player) {
        throw new BotError(
          "player_not_found",
          "Player not found",
          `No player named “${wanted}” is tracked by the bot.`,
          "Call get_bot_state to see nearby entities and players in range.",
        );
      }
      if (!player.entity || typeof player.entity.id !== "number") {
        throw new BotError(
          "player_not_visible",
          "Player not visible",
          `Player “${player.username}” is tracked but not loaded in the bot's world.`,
          "Move closer or wait for the player to enter render distance.",
        );
      }
      if (selfId !== undefined && player.entity.id === selfId) {
        throw new BotError(
          "invalid_follow_target",
          "Invalid follow target",
          "The bot cannot follow itself.",
        );
      }
      return {
        entity: player.entity,
        username: player.username,
        entityId: player.entity.id,
      };
    }
    if (typeof input.entityId === "number") {
      const entity = this.bot.entities?.[input.entityId];
      if (!entity) {
        throw new BotError(
          "entity_not_found",
          "Entity not found",
          `No visible entity has id ${input.entityId}.`,
          "Call get_bot_state to list nearby entities and their ids.",
        );
      }
      if (selfId !== undefined && input.entityId === selfId) {
        throw new BotError(
          "invalid_follow_target",
          "Invalid follow target",
          "The bot cannot follow itself.",
        );
      }
      return {
        entity,
        username: typeof entity.username === "string" ? entity.username : null,
        entityId: input.entityId,
      };
    }
    throw new BotError(
      "invalid_follow_target",
      "No follow target",
      "Pass a player username or an entity id from get_bot_state.",
    );
  }

  stop(): BotStopResult {
    const active = this.navigation.status === "walking" || this.navigation.status === "following";
    this.clearGoalSilently();
    if (!active) {
      return { stopped: false, navigation: this.getSnapshot() };
    }
    this.followEntityId = null;
    this.setNavigation(
      { status: "stopped", updatedAt: this.now(), pathLength: 0, error: null },
      true,
    );
    this.settlePending({ arrived: false, timedOut: false, stopped: true });
    return { stopped: true, navigation: this.getSnapshot() };
  }

  /** Force stop used by the walk timeout path. */
  private stopInternal(): void {
    this.clearGoalSilently();
    if (this.navigation.status === "walking" || this.navigation.status === "following") {
      this.followEntityId = null;
      this.setNavigation(
        { status: "stopped", updatedAt: this.now(), pathLength: 0, error: null },
        true,
      );
    }
  }

  handleBotEnded(): void {
    const active = this.navigation.status === "walking" || this.navigation.status === "following";
    this.clearGoalSilently();
    this.followEntityId = null;
    if (!active) {
      this.settlePending(
        { arrived: false, timedOut: false, stopped: true },
        new BotError("bot_disconnected", "Bot disconnected", "The bot disconnected."),
      );
      return;
    }
    const message = "The bot disconnected during navigation.";
    this.setNavigation({ status: "error", updatedAt: this.now(), error: message }, true);
    this.settlePending(
      { arrived: false, timedOut: false, stopped: false },
      new BotError("bot_disconnected", "Bot disconnected", message),
    );
  }

  private handleGoalReached(): void {
    if (this.navigation.status !== "walking") return;
    this.followEntityId = null;
    this.setNavigation(
      {
        status: "arrived",
        updatedAt: this.now(),
        pathStatus: "success",
        pathLength: 0,
        error: null,
      },
      true,
    );
    this.settlePending({ arrived: true, timedOut: false, stopped: false });
  }

  private handlePathUpdate(raw: unknown): void {
    if (!raw || typeof raw !== "object") return;
    const results = raw as { status?: unknown; path?: unknown };
    if (
      results.status === "success" ||
      results.status === "partial" ||
      results.status === "noPath" ||
      results.status === "timeout"
    ) {
      this.navigation.pathStatus = results.status as BotNavigationPathStatus;
    }
    if (Array.isArray(results.path)) this.navigation.pathLength = results.path.length;
    if (results.status !== "noPath" && results.status !== "timeout") return;
    if (this.navigation.status !== "walking" && this.navigation.status !== "following") return;
    const timedOut = results.status === "timeout";
    const message = timedOut
      ? "Path search timed out before finding a route."
      : "No path to the goal was found.";
    this.followEntityId = null;
    this.clearGoalSilently();
    this.setNavigation(
      {
        status: "error",
        updatedAt: this.now(),
        error: message,
      },
      true,
    );
    this.settlePending(
      { arrived: false, timedOut: false, stopped: false },
      new BotError(
        timedOut ? "path_timeout" : "no_path",
        timedOut ? "Path search timed out" : "No path to the goal",
        message,
        "Move closer, pick a reachable point, or set allow_dig: true if the target is enclosed.",
      ),
    );
  }

  private handlePathStop(): void {
    if (this.navigation.status !== "walking" && this.navigation.status !== "following") return;
    const follow = this.navigation.goal?.kind === "follow";
    this.followEntityId = null;
    this.setNavigation(
      {
        status: "stopped",
        updatedAt: this.now(),
        pathLength: 0,
        error: follow ? "Follow target is no longer available." : null,
      },
      true,
    );
    this.settlePending({ arrived: false, timedOut: false, stopped: true });
  }

  private handleEntityGone(entity: unknown): void {
    if (this.followEntityId === null) return;
    const entityId =
      entity && typeof entity === "object" ? (entity as { id?: unknown }).id : undefined;
    if (entityId !== this.followEntityId) return;
    if (this.navigation.status !== "following") return;
    this.followEntityId = null;
    this.clearGoalSilently();
    this.setNavigation(
      {
        status: "stopped",
        updatedAt: this.now(),
        pathLength: 0,
        error: "Follow target is no longer visible.",
      },
      true,
    );
  }

  dispose(): void {
    this.clearPendingTimer();
    this.settlePending(
      { arrived: false, timedOut: false, stopped: true },
      new BotError("bot_disconnected", "Bot disconnected", "The bot was disposed."),
    );
    this.clearGoalSilently();
    this.followEntityId = null;
    const off = this.bot.removeListener ?? this.bot.off;
    if (typeof off === "function") {
      for (const [event, handler] of this.listeners) {
        try {
          off.call(this.bot, event, handler);
        } catch {
          // The underlying bot may already be torn down.
        }
      }
    }
    this.listeners.length = 0;
    this.available = false;
  }
}
