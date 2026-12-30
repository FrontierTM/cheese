import { renderComponentText } from "@/main/bots/itemSemantics";
import type { SessionPacketEvent, SessionPacketSource } from "@/main/bots/SessionPacketMonitor";
import { finiteNumber, recordOf } from "./packetFields";
import { serializePacketSlot } from "./windowPackets";

type GuiEventCategory = "click" | "window" | "slot" | "cursor" | "dialog" | "chat" | "other";

export interface GuiEvent {
  sequence: number;
  timestamp: number;
  source: SessionPacketSource;
  direction: SessionPacketEvent["direction"];
  state: SessionPacketEvent["state"];
  name: string;
  category: GuiEventCategory;
  summary: string;
  windowId: number | null;
  stateId: number | null;
  data?: unknown;
}

const GUI_PACKET_NAMES = new Set([
  "window_click",
  "window_items",
  "set_slot",
  "set_cursor_item",
  "open_window",
  "open_horse_window",
  "close_window",
  "show_dialog",
  "clear_dialog",
  "custom_click_action",
  "system_chat",
  "chat",
  "player_chat",
  "profileless_chat",
  "chat_message",
  "chat_command",
  "action_bar",
  "scoreboard_objective",
  "scoreboard_score",
  "scoreboard_display_objective",
  "reset_score",
]);

const CLICK_NAMES = new Set(["window_click", "custom_click_action"]);
const WINDOW_NAMES = new Set(["open_window", "open_horse_window", "close_window"]);
const SLOT_NAMES = new Set(["window_items", "set_slot"]);
const CURSOR_NAMES = new Set(["set_cursor_item"]);
const DIALOG_NAMES = new Set(["show_dialog", "clear_dialog"]);
const CHAT_NAMES = new Set([
  "system_chat",
  "chat",
  "player_chat",
  "profileless_chat",
  "chat_message",
  "chat_command",
  "action_bar",
]);

function itemLabel(version: string | undefined, raw: unknown): string {
  const item = serializePacketSlot(version, raw, 0);
  if (!item) return "empty";
  return item.count > 1 ? `${item.displayName} x${item.count}` : item.displayName;
}

function slotCount(data: Record<string, unknown>): number {
  const items = Array.isArray(data.items) ? data.items : [];
  return items.filter((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const record = entry as Record<string, unknown>;
    if (record.present === false) return false;
    if (typeof record.itemCount === "number") return record.itemCount > 0;
    if (typeof record.blockId === "number") return record.blockId !== -1;
    return Boolean(record.name);
  }).length;
}

function chatTextFromPacket(name: string, data: Record<string, unknown>): string {
  if (name === "chat_command") return `/${String(data.command ?? data.message ?? "")}`;
  if (name === "chat_message") return String(data.message ?? "");
  const source =
    data.content ?? data.message ?? data.text ?? data.formattedMessage ?? data.signedContent ?? "";
  const rendered = renderComponentText(source);
  if (rendered.text) return rendered.text;
  if (typeof data.sender === "string" && data.sender) return data.sender;
  return "";
}

function truncate(text: string, limit = 120): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length > limit ? `${normalized.slice(0, limit - 3)}...` : normalized;
}

function categoryForPacket(name: string): GuiEventCategory {
  if (CLICK_NAMES.has(name)) return "click";
  if (WINDOW_NAMES.has(name)) return "window";
  if (SLOT_NAMES.has(name)) return "slot";
  if (CURSOR_NAMES.has(name)) return "cursor";
  if (DIALOG_NAMES.has(name)) return "dialog";
  if (CHAT_NAMES.has(name)) return "chat";
  return "other";
}

export function isGuiTimelinePacket(name: string): boolean {
  return GUI_PACKET_NAMES.has(name);
}

export function summarizePacket(
  name: string,
  direction: SessionPacketEvent["direction"],
  data: unknown,
  version?: string,
): {
  summary: string;
  windowId: number | null;
  stateId: number | null;
  category: GuiEventCategory;
} {
  const record = recordOf(data);
  const windowId = finiteNumber(record.windowId ?? record.window_id);
  const stateId = finiteNumber(record.stateId ?? record.state_id);
  const prefix = direction === "outgoing" ? "OUT" : "IN";
  switch (name) {
    case "window_click": {
      const changed = Array.isArray(record.changedSlots) ? record.changedSlots.length : 0;
      const cursor = itemLabel(version, record.cursorItem);
      return {
        category: "click",
        windowId,
        stateId,
        summary: `${prefix} window_click window=${windowId ?? "?"} stateId=${stateId ?? "?"} slot=${String(record.slot ?? "?")} button=${String(record.mouseButton ?? "?")} mode=${String(record.mode ?? "?")} changed=${changed} cursor=${cursor}`,
      };
    }
    case "custom_click_action": {
      return {
        category: "click",
        windowId: null,
        stateId: null,
        summary: `${prefix} custom_click_action id=${String(record.id ?? "?")}${record.nbt !== undefined && record.nbt !== null ? " with payload" : ""}`,
      };
    }
    case "open_window":
    case "open_horse_window": {
      const title = renderComponentText(record.windowTitle ?? record.title ?? "");
      return {
        category: "window",
        windowId,
        stateId,
        summary: `${prefix} ${name} window=${windowId ?? "?"} type=${String(record.inventoryType ?? "?")} title="${truncate(title.text, 60)}"`,
      };
    }
    case "close_window":
      return {
        category: "window",
        windowId,
        stateId,
        summary: `${prefix} close_window window=${windowId ?? "?"}`,
      };
    case "window_items": {
      const total = Array.isArray(record.items) ? record.items.length : 0;
      const nonEmpty = slotCount(record);
      return {
        category: "slot",
        windowId,
        stateId,
        summary: `${prefix} window_items window=${windowId ?? "?"} stateId=${stateId ?? "?"} slots=${total} nonEmpty=${nonEmpty} cursor=${itemLabel(version, record.carriedItem ?? record.cursorItem)}`,
      };
    }
    case "set_slot":
      return {
        category: "slot",
        windowId,
        stateId,
        summary: `${prefix} set_slot window=${windowId ?? "?"} stateId=${stateId ?? "?"} slot=${String(record.slot ?? "?")} item=${itemLabel(version, record.item)}`,
      };
    case "set_cursor_item":
      return {
        category: "cursor",
        windowId,
        stateId,
        summary: `${prefix} set_cursor_item cursor=${itemLabel(version, record.contents ?? record.item)}`,
      };
    case "show_dialog": {
      const holder = recordOf(record.dialog);
      const inner = recordOf(holder.data ?? holder.dialog ?? record.dialog ?? record);
      const title = renderComponentText(inner.title ?? inner.external_title ?? "Dialog");
      return {
        category: "dialog",
        windowId: null,
        stateId: null,
        summary: `${prefix} show_dialog title="${truncate(title.text, 60)}" type=${String(inner.type ?? "?")}`,
      };
    }
    case "clear_dialog":
      return {
        category: "dialog",
        windowId: null,
        stateId: null,
        summary: `${prefix} clear_dialog`,
      };
    default: {
      if (CHAT_NAMES.has(name)) {
        const text = truncate(chatTextFromPacket(name, record));
        return {
          category: "chat",
          windowId: null,
          stateId: null,
          summary: `${prefix} ${name}${text ? `: ${text}` : ""}`,
        };
      }
      return {
        category: categoryForPacket(name),
        windowId,
        stateId,
        summary: `${prefix} ${name}${windowId !== null ? ` window=${windowId}` : ""}${stateId !== null ? ` stateId=${stateId}` : ""}`,
      };
    }
  }
}

export function guiEventFromPacket(event: SessionPacketEvent): GuiEvent | null {
  if (!isGuiTimelinePacket(event.name)) return null;
  const summary = summarizePacket(event.name, event.direction, event.data, event.version);
  return {
    sequence: event.sequence,
    timestamp: event.timestamp,
    source: event.source,
    direction: event.direction,
    state: event.state,
    name: event.name,
    category: summary.category,
    summary: summary.summary,
    windowId: summary.windowId,
    stateId: summary.stateId,
    data: event.data,
  };
}
