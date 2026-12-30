import { Movements } from "mineflayer-pathfinder";
import { BotError } from "./errors";
import type { BotFollowInput, BotNavigationSnapshot, MineflayerBot, Point3 } from "./types";

export interface ResolvedFollowTarget {
  entity: any;
  username: string | null;
  entityId: number;
}

export function createIdleNavigation(): BotNavigationSnapshot {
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

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function distanceBetween(left: Point3, right: Point3): number {
  return round2(Math.hypot(left.x - right.x, left.y - right.y, left.z - right.z));
}

export function createBotMovements(
  bot: MineflayerBot,
  input: {
    sprint: boolean;
    parkour: boolean;
    allowDig: boolean;
  },
): Movements {
  const movements = new Movements(bot as never);
  movements.canDig = input.allowDig;
  movements.allow1by1towers = false;
  movements.allowParkour = input.parkour;
  movements.allowSprinting = input.sprint;
  movements.canOpenDoors = false;
  movements.dontCreateFlow = true;
  movements.dontMineUnderFallingBlock = true;
  movements.allowFreeMotion = false;
  return movements;
}

export function resolveFollowTarget(
  bot: MineflayerBot,
  input: BotFollowInput,
  subject: "bot" | "session",
): ResolvedFollowTarget {
  const selfId = bot.entity?.id;
  const wanted = input.username?.trim() ?? "";
  if (wanted) {
    const players = bot.players && typeof bot.players === "object" ? bot.players : {};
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
        `No player named “${wanted}” is tracked by the ${subject}.`,
        "Call get_state to see nearby entities and players in range.",
      );
    }
    if (!player.entity || typeof player.entity.id !== "number") {
      throw new BotError(
        "player_not_visible",
        "Player not visible",
        `Player “${player.username}” is tracked but not loaded in the ${subject}'s world.`,
        "Move closer or wait for the player to enter render distance.",
      );
    }
    if (selfId !== undefined && player.entity.id === selfId) {
      throw new BotError(
        "invalid_follow_target",
        "Invalid follow target",
        `The ${subject} cannot follow itself.`,
      );
    }
    return {
      entity: player.entity,
      username: player.username,
      entityId: player.entity.id,
    };
  }
  if (typeof input.entityId === "number") {
    const entity = bot.entities?.[input.entityId];
    if (!entity) {
      throw new BotError(
        "entity_not_found",
        "Entity not found",
        `No visible entity has id ${input.entityId}.`,
        "Call get_state to list nearby entities and their ids.",
      );
    }
    if (selfId !== undefined && input.entityId === selfId) {
      throw new BotError(
        "invalid_follow_target",
        "Invalid follow target",
        `The ${subject} cannot follow itself.`,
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
    "Pass a player username or an entity id from get_state.",
  );
}
