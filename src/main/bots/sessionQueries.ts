import type { PacketDirection, ProtocolState } from "@shared/contracts/models";
import { compileGlobRegex } from "@shared/text/glob";
import { toJsonSafe } from "@/main/capture/preview/jsonSafe";
import { matchesItemQuery, matchesTextQuery } from "./botState";
import { BotError } from "./errors";
import type { SessionPacketEvent } from "./SessionPacketMonitor";
import type {
  BotChatMessage,
  BotInventorySnapshot,
  BotItemStack,
  BotScoreboard,
  BotScoreboardState,
  BotWindowSnapshot,
  InventoryQuery,
  WindowQuery,
} from "./types";

export interface PacketQuery {
  direction?: PacketDirection;
  state?: ProtocolState;
  name?: string;
  contains?: string;
  regex?: string;
  caseSensitive?: boolean;
}

export interface ChatFilter {
  afterId?: number;
  channel?: BotChatMessage["channel"];
  sender?: string;
  contains?: string;
  regex?: string;
  caseSensitive?: boolean;
}

export interface WindowFilter {
  windowId?: number;
  type?: string;
  title?: string;
  slot?: number;
  slotEmpty?: boolean;
  item?: string;
}

export type ScoreboardPosition = "sidebar" | "list" | "below_name";

export interface ScoreboardFilter {
  position?: ScoreboardPosition | "any";
  title?: string;
  contains?: string;
}

export interface MatchingScoreboard {
  position: ScoreboardPosition;
  scoreboard: BotScoreboard;
}

export function compileRegex(pattern: string | undefined, caseSensitive = false): RegExp | null {
  if (!pattern) return null;
  if (pattern.length > 500) {
    throw new BotError(
      "invalid_regex",
      "Regular expression is too long",
      "Regular expressions are limited to 500 characters.",
    );
  }
  try {
    return new RegExp(pattern, caseSensitive ? "" : "i");
  } catch (error) {
    throw new BotError(
      "invalid_regex",
      "Invalid regular expression",
      error instanceof Error ? error.message : String(error),
      "Check the regular expression syntax and try again.",
    );
  }
}

export function matchesOptionalText(value: string, query: string, caseSensitive = false): boolean {
  const needle = query.trim();
  if (!needle) return true;
  if (!caseSensitive) return matchesTextQuery(value, needle);
  if (/[*?]/.test(needle)) {
    return compileGlobRegex(needle, true)?.test(value) ?? false;
  }
  return value.includes(needle);
}

const packetSearchTextCache = new WeakMap<object, string>();

export function packetSearchText(event: SessionPacketEvent): string {
  const cached = packetSearchTextCache.get(event);
  if (cached !== undefined) return cached;
  try {
    const text = JSON.stringify(toJsonSafe(event.data)) ?? "";
    packetSearchTextCache.set(event, text);
    return text;
  } catch {
    return "";
  }
}

export function buildPacketPredicate(query: PacketQuery): (event: SessionPacketEvent) => boolean {
  const regex = compileRegex(query.regex, query.caseSensitive === true);
  const contains = query.contains ?? "";
  const caseSensitive = query.caseSensitive === true;
  return (event) => {
    if (query.direction && event.direction !== query.direction) return false;
    if (query.state && event.state !== query.state) return false;
    if (query.name && !matchesTextQuery(event.name, query.name)) return false;
    if (!contains && !regex) return true;
    const text = packetSearchText(event);
    if (contains) {
      if (caseSensitive) {
        if (!text.includes(contains)) return false;
      } else if (!text.toLowerCase().includes(contains.toLowerCase())) {
        return false;
      }
    }
    if (regex) {
      regex.lastIndex = 0;
      if (!regex.test(text)) return false;
    }
    return true;
  };
}

function chatMatches(message: BotChatMessage, filter: ChatFilter, regex: RegExp | null): boolean {
  if (filter.afterId !== undefined && message.id <= filter.afterId) return false;
  if (filter.channel && message.channel !== filter.channel) return false;
  if (filter.sender && !matchesTextQuery(message.sender ?? "", filter.sender)) return false;
  const text = `${message.text}\n${message.motd}`;
  if (filter.contains && !matchesOptionalText(text, filter.contains, filter.caseSensitive)) {
    return false;
  }
  if (regex) {
    regex.lastIndex = 0;
    if (!regex.test(text)) return false;
  }
  return true;
}

export function buildChatPredicate(query: ChatFilter = {}): (message: BotChatMessage) => boolean {
  const regex = compileRegex(query.regex, query.caseSensitive === true);
  return (message) => chatMatches(message, query, regex);
}

export function filterChatMessages(
  messages: readonly BotChatMessage[],
  query: ChatFilter = {},
): BotChatMessage[] {
  return messages.filter(buildChatPredicate(query));
}

export function windowMatchesFilter(
  window: BotWindowSnapshot | null,
  filter: WindowFilter,
): boolean {
  if (!window) return false;
  if (filter.windowId !== undefined && window.id !== filter.windowId) return false;
  if (filter.type && !matchesTextQuery(window.type, filter.type)) return false;
  if (filter.title) {
    const title = `${window.title}\n${window.titleMotd}`;
    if (!matchesTextQuery(title, filter.title)) return false;
  }
  if (filter.slot !== undefined) {
    if (filter.slot < 0 || filter.slot >= window.slots.length) return false;
    const item = window.slots[filter.slot] ?? null;
    if (filter.slotEmpty === true) return item === null;
    if (filter.item !== undefined) return matchesItemQuery(item, filter.item);
    return true;
  }
  if (filter.slotEmpty === true) return false;
  if (filter.item !== undefined) {
    return window.slots.some((item) => matchesItemQuery(item, filter.item ?? ""));
  }
  return true;
}

export function filterWindowSnapshot(
  window: BotWindowSnapshot | null,
  query: Pick<WindowQuery, "includeEmpty" | "item">,
): { window: BotWindowSnapshot | null; matches: BotItemStack[] | null } {
  if (!window) return { window: null, matches: null };
  const matches = query.item
    ? window.slots.filter(
        (item): item is BotItemStack => item !== null && matchesItemQuery(item, query.item ?? ""),
      )
    : null;
  const result = query.includeEmpty
    ? window
    : {
        ...window,
        slots: window.slots.filter((item): item is BotItemStack => item !== null),
      };
  return { window: result, matches };
}

export function filterInventorySnapshot(
  inventory: BotInventorySnapshot,
  query: Pick<InventoryQuery, "includeEmpty" | "item">,
): { inventory: BotInventorySnapshot; matches: BotItemStack[] | null } {
  const matches = query.item
    ? inventory.slots.filter(
        (item): item is BotItemStack => item !== null && matchesItemQuery(item, query.item ?? ""),
      )
    : null;
  if (query.includeEmpty) return { inventory, matches };
  return {
    inventory: {
      ...inventory,
      slots: inventory.slots.filter((item): item is BotItemStack => item !== null),
      main: inventory.main.filter((item): item is BotItemStack => item !== null),
      hotbar: inventory.hotbar.filter((item): item is BotItemStack => item !== null),
    },
    matches,
  };
}

function scoreboardMatches(scoreboard: BotScoreboard, filter: ScoreboardFilter): boolean {
  if (
    filter.title &&
    !matchesTextQuery(`${scoreboard.title}\n${scoreboard.titleMotd}`, filter.title)
  ) {
    return false;
  }
  if (filter.contains) {
    const text = [
      scoreboard.title,
      scoreboard.titleMotd,
      ...scoreboard.items.flatMap((item) => [
        item.name,
        item.displayName,
        item.displayMotd,
        String(item.value),
      ]),
    ].join("\n");
    if (!matchesTextQuery(text, filter.contains)) return false;
  }
  return true;
}

const SCOREBOARD_KEYS: Array<{ position: ScoreboardPosition; key: keyof BotScoreboardState }> = [
  { position: "sidebar", key: "sidebar" },
  { position: "list", key: "list" },
  { position: "below_name", key: "belowName" },
];

export function matchingScoreboards(
  state: BotScoreboardState,
  filter: ScoreboardFilter,
): MatchingScoreboard[] {
  const wanted = filter.position ?? "any";
  const entries: MatchingScoreboard[] = [];
  for (const entry of SCOREBOARD_KEYS) {
    if (wanted !== "any" && entry.position !== wanted) continue;
    const scoreboard = state[entry.key];
    if (!scoreboard) continue;
    if (!scoreboardMatches(scoreboard, filter)) continue;
    entries.push({ position: entry.position, scoreboard });
  }
  return entries;
}

export function scoreboardFingerprint(
  state: BotScoreboardState,
  position: ScoreboardPosition | "any",
): string {
  const subset =
    position === "any"
      ? state
      : {
          sidebar: position === "sidebar" ? state.sidebar : null,
          list: position === "list" ? state.list : null,
          belowName: position === "below_name" ? state.belowName : null,
        };
  return JSON.stringify(subset);
}

export async function waitForCondition<T>(options: {
  timeoutMs: number;
  pollMs?: number;
  now?: () => number;
  read: () =>
    | { done: boolean; value: T; cancelled?: boolean }
    | Promise<{ done: boolean; value: T; cancelled?: boolean }>;
}): Promise<{
  matched: boolean;
  timedOut: boolean;
  cancelled: boolean;
  waitedMs: number;
  value: T;
}> {
  const now = options.now ?? (() => Date.now());
  const pollMs = Math.max(5, options.pollMs ?? 25);
  const startedAt = now();
  for (;;) {
    const current = await options.read();
    if (current.cancelled) {
      return {
        matched: false,
        timedOut: false,
        cancelled: true,
        waitedMs: Math.max(0, now() - startedAt),
        value: current.value,
      };
    }
    if (current.done) {
      return {
        matched: true,
        timedOut: false,
        cancelled: false,
        waitedMs: Math.max(0, now() - startedAt),
        value: current.value,
      };
    }
    const elapsed = now() - startedAt;
    if (elapsed >= options.timeoutMs) {
      return {
        matched: false,
        timedOut: true,
        cancelled: false,
        waitedMs: Math.max(0, elapsed),
        value: current.value,
      };
    }
    await new Promise<void>((resolve) =>
      setTimeout(resolve, Math.min(pollMs, options.timeoutMs - elapsed)),
    );
  }
}
