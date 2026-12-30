import type {
  PacketClearEvent,
  SessionPacketEvent,
  SessionPacketSource,
} from "@/main/bots/SessionPacketMonitor";
import type { BotItemStack, BotWindowSnapshot } from "@/main/bots/types";
import { buildDialogRecord, type DialogRecord } from "./dialogState";
import { finiteNumber, recordOf } from "./packetFields";
import { type GuiEvent, guiEventFromPacket, isGuiTimelinePacket } from "./packetSummary";
import {
  applyLayoutToWindow,
  containerSlotsForType,
  inferWindowLayout,
  normalizeWindowType,
  serializePacketSlot,
  titleFromPacket,
} from "./windowPackets";

export interface WindowHistoryEntry {
  snapshotId: number;
  sequence: number;
  timestamp: number;
  source: SessionPacketSource;
  windowId: number;
  open: boolean;
  reason: string;
  window: BotWindowSnapshot;
}

interface SourceState {
  version: string | null;
  windows: Map<number, BotWindowSnapshot>;
  openWindows: Set<number>;
  activeWindowId: number | null;
  history: WindowHistoryEntry[];
  snapshotsById: Map<number, WindowHistoryEntry>;
  latestByWindowId: Map<number, WindowHistoryEntry>;
  events: GuiEvent[];
  dialog: DialogRecord | null;
  lastDialog: DialogRecord | null;
}

const HISTORY_LIMIT = 400;
const EVENT_LIMIT = 3000;

function cloneWindow(window: BotWindowSnapshot): BotWindowSnapshot {
  return JSON.parse(JSON.stringify(window)) as BotWindowSnapshot;
}

function emptyWindow(
  windowId: number,
  type: string,
  title: { text: string; motd: string },
): BotWindowSnapshot {
  const containerSlots = windowId === 0 ? 9 : containerSlotsForType(type);
  const total = windowId === 0 ? 46 : containerSlots + 36;
  const layout = inferWindowLayout(windowId, type, total);
  return {
    id: windowId,
    type,
    title: title.text,
    titleMotd: title.motd,
    slots: Array.from({ length: total }, () => null),
    containerSlots: layout.containerSlots,
    inventoryStart: layout.inventoryStart,
    inventoryEnd: layout.inventoryEnd,
    hotbarStart: layout.hotbarStart,
    cursorItem: null,
  };
}

function createSourceState(): SourceState {
  return {
    version: null,
    windows: new Map(),
    openWindows: new Set(),
    activeWindowId: null,
    history: [],
    snapshotsById: new Map(),
    latestByWindowId: new Map(),
    events: [],
    dialog: null,
    lastDialog: null,
  };
}

/** Packet-derived authoritative window, history, event, and dialog state per session source. */
export class WindowTracker {
  private readonly sources = new Map<SessionPacketSource, SourceState>();
  private snapshotCounter = 0;

  constructor(
    private readonly maxHistory = HISTORY_LIMIT,
    private readonly maxEvents = EVENT_LIMIT,
  ) {}

  handleMonitorUpdate(
    update: { type: "packet"; event: SessionPacketEvent } | PacketClearEvent,
  ): void {
    if (update.type === "clear") {
      this.sources.set(update.source, createSourceState());
      return;
    }
    this.handlePacket(update.event);
  }

  private handlePacket(event: SessionPacketEvent): void {
    const state = this.sourceState(event.source);
    if (event.version) state.version = event.version;
    const version = event.version ?? state.version ?? undefined;

    if (isGuiTimelinePacket(event.name)) {
      const guiEvent = guiEventFromPacket(event);
      if (guiEvent) {
        state.events.push(guiEvent);
        if (state.events.length > this.maxEvents) {
          state.events.splice(0, state.events.length - this.maxEvents);
        }
      }
    }

    if (event.name === "show_dialog" || event.name === "clear_dialog") {
      this.handleDialogPacket(state, event);
      return;
    }
    if (event.direction !== "incoming") return;
    if (event.state !== "play") return;

    switch (event.name) {
      case "open_window":
      case "open_horse_window":
        this.handleOpenWindow(state, event, version);
        break;
      case "window_items":
        this.handleWindowItems(state, event, version);
        break;
      case "set_slot":
        this.handleSetSlot(state, event, version);
        break;
      case "set_cursor_item":
        this.handleSetCursor(state, event, version);
        break;
      case "close_window":
        this.handleCloseWindow(state, event);
        break;
      case "login":
      case "respawn":
        this.closeActiveWindow(state, event, event.name);
        break;
      default:
        break;
    }
  }

  resetSource(source: SessionPacketSource): void {
    this.sources.set(source, createSourceState());
  }

  private sourceState(source: SessionPacketSource): SourceState {
    let state = this.sources.get(source);
    if (!state) {
      state = createSourceState();
      this.sources.set(source, state);
    }
    return state;
  }

  private handleDialogPacket(state: SourceState, event: SessionPacketEvent): void {
    if (event.name === "show_dialog") {
      const raw = recordOf(event.data).dialog ?? event.data;
      const record = buildDialogRecord({
        raw,
        source: event.source,
        timestamp: event.timestamp,
        sequence: event.sequence,
        open: true,
      });
      if (record) {
        state.dialog = record;
        state.lastDialog = record;
      }
      return;
    }
    if (state.dialog) {
      state.dialog = { ...state.dialog, open: false };
      state.lastDialog = state.dialog;
    }
    state.dialog = null;
  }

  private handleOpenWindow(
    state: SourceState,
    event: SessionPacketEvent,
    version: string | undefined,
  ): void {
    const data = recordOf(event.data);
    const windowId = finiteNumber(data.windowId ?? data.window_id);
    if (windowId === null) return;
    const type = normalizeWindowType(data.inventoryType ?? data.type);
    const title = titleFromPacket(data);
    const window = emptyWindow(
      windowId,
      type === "minecraft:container" ? normalizeWindowType(data.inventoryType ?? 0) : type,
      title,
    );
    if (event.name === "open_horse_window") {
      window.type = "minecraft:horse";
      const horseSlots = Math.max(1, finiteNumber(data.nbSlots ?? data.slots) ?? 15);
      const layout = inferWindowLayout(windowId, window.type, horseSlots + 36);
      window.slots = Array.from({ length: horseSlots + 36 }, () => null);
      window.containerSlots = layout.containerSlots;
      window.inventoryStart = layout.inventoryStart;
      window.inventoryEnd = layout.inventoryEnd;
      window.hotbarStart = layout.hotbarStart;
    }
    state.windows.set(windowId, window);
    state.openWindows.add(windowId);
    if (windowId !== 0) state.activeWindowId = windowId;
    this.recordSnapshot(state, event, windowId, true, event.name, window, version);
  }

  private handleWindowItems(
    state: SourceState,
    event: SessionPacketEvent,
    version: string | undefined,
  ): void {
    const data = recordOf(event.data);
    const windowId = finiteNumber(data.windowId ?? data.window_id) ?? 0;
    const rawItems = Array.isArray(data.items) ? data.items : [];
    const existing = state.windows.get(windowId);
    const base =
      existing ??
      emptyWindow(windowId, windowId === 0 ? "minecraft:inventory" : "minecraft:container", {
        text: "",
        motd: "",
      });
    const items: Array<BotItemStack | null> = rawItems.map((raw, index) =>
      serializePacketSlot(version, raw, index),
    );
    const type = base.type || "minecraft:container";
    let window: BotWindowSnapshot = {
      ...base,
      slots: items,
    };
    if (items.length > 0) {
      window = applyLayoutToWindow(window, type, items.length);
    }
    const cursor = serializePacketSlot(version, data.carriedItem ?? data.cursorItem, -1, -1);
    window = { ...window, cursorItem: cursor };
    const stateId = finiteNumber(data.stateId ?? data.state_id);
    if (stateId !== null) window.stateId = stateId;
    if (existing?.stateId !== undefined && stateId === null) window.stateId = existing.stateId;
    state.windows.set(windowId, window);
    if (windowId === 0) {
      state.openWindows.add(0);
    } else if (state.activeWindowId === null) {
      state.activeWindowId = windowId;
    }
    if (windowId !== 0) state.openWindows.add(windowId);
    this.recordSnapshot(state, event, windowId, true, event.name, window, version);
  }

  private handleSetSlot(
    state: SourceState,
    event: SessionPacketEvent,
    version: string | undefined,
  ): void {
    const data = recordOf(event.data);
    const windowId = finiteNumber(data.windowId ?? data.window_id) ?? state.activeWindowId ?? 0;
    const slot = finiteNumber(data.slot);
    if (slot === null || slot < 0) return;
    const existing = state.windows.get(windowId);
    const base =
      existing ??
      emptyWindow(windowId, windowId === 0 ? "minecraft:inventory" : "minecraft:container", {
        text: "",
        motd: "",
      });
    const slots = [...base.slots];
    if (slot >= slots.length) slots.length = slot + 1;
    slots[slot] = serializePacketSlot(version, data.item, slot);
    const window: BotWindowSnapshot = { ...base, slots };
    const stateId = finiteNumber(data.stateId ?? data.state_id);
    if (stateId !== null) window.stateId = stateId;
    state.windows.set(windowId, window);
    if (windowId !== 0) {
      state.openWindows.add(windowId);
      if (state.activeWindowId === null) state.activeWindowId = windowId;
    }
    this.recordSnapshot(state, event, windowId, true, event.name, window, version);
  }

  private handleSetCursor(
    state: SourceState,
    event: SessionPacketEvent,
    version: string | undefined,
  ): void {
    const data = recordOf(event.data);
    const windowId = state.activeWindowId ?? 0;
    const existing = state.windows.get(windowId);
    const base =
      existing ??
      emptyWindow(windowId, windowId === 0 ? "minecraft:inventory" : "minecraft:container", {
        text: "",
        motd: "",
      });
    const cursor = serializePacketSlot(
      version,
      data.contents ?? data.item ?? data.carriedItem,
      -1,
      -1,
    );
    const window: BotWindowSnapshot = { ...base, cursorItem: cursor };
    state.windows.set(windowId, window);
    this.recordSnapshot(state, event, windowId, true, event.name, window, version);
  }

  private handleCloseWindow(state: SourceState, event: SessionPacketEvent): void {
    const data = recordOf(event.data);
    const windowId = finiteNumber(data.windowId ?? data.window_id) ?? state.activeWindowId;
    if (windowId === null) return;
    const existing = state.windows.get(windowId);
    if (!existing) {
      state.openWindows.delete(windowId);
      if (state.activeWindowId === windowId) state.activeWindowId = null;
      return;
    }
    state.openWindows.delete(windowId);
    if (state.activeWindowId === windowId) state.activeWindowId = null;
    this.recordSnapshot(
      state,
      event,
      windowId,
      false,
      event.name,
      existing,
      state.version ?? undefined,
    );
  }

  private closeActiveWindow(state: SourceState, event: SessionPacketEvent, reason: string): void {
    const active = state.activeWindowId;
    if (active === null) return;
    const existing = state.windows.get(active);
    state.openWindows.delete(active);
    state.activeWindowId = null;
    if (existing) {
      this.recordSnapshot(
        state,
        event,
        active,
        false,
        reason,
        existing,
        state.version ?? undefined,
      );
    }
  }

  private recordSnapshot(
    state: SourceState,
    event: SessionPacketEvent,
    windowId: number,
    open: boolean,
    reason: string,
    sourceWindow: BotWindowSnapshot,
    version: string | undefined,
  ): void {
    const snapshotId = ++this.snapshotCounter;
    const snapshot = cloneWindow(sourceWindow);
    snapshot.id = windowId;
    snapshot.source = event.source;
    snapshot.timestamp = event.timestamp;
    snapshot.sequence = event.sequence;
    snapshot.snapshotId = snapshotId;
    snapshot.stateId = sourceWindow.stateId ?? null;
    // Keep the version hint referenced for future packet-derived item enrichment.
    void version;
    const entry: WindowHistoryEntry = {
      snapshotId,
      sequence: event.sequence,
      timestamp: event.timestamp,
      source: event.source,
      windowId,
      open,
      reason,
      window: snapshot,
    };
    state.history.push(entry);
    if (state.history.length > this.maxHistory) {
      const removed = state.history.splice(0, state.history.length - this.maxHistory);
      for (const old of removed) state.snapshotsById.delete(old.snapshotId);
    }
    state.snapshotsById.set(snapshotId, entry);
    state.latestByWindowId.set(windowId, entry);
  }

  activeWindowId(source: SessionPacketSource): number | null {
    const state = this.sources.get(source);
    if (!state || state.activeWindowId === null) return null;
    return state.openWindows.has(state.activeWindowId) ? state.activeWindowId : null;
  }

  authoritativeWindow(source: SessionPacketSource): WindowHistoryEntry | null {
    const state = this.sources.get(source);
    if (!state) return null;
    const windowId = this.activeWindowId(source);
    if (windowId === null) return null;
    const entry = state.latestByWindowId.get(windowId);
    if (!entry?.open) return null;
    return { ...entry, window: cloneWindow(entry.window) };
  }

  latestWindowEntry(source: SessionPacketSource, windowId?: number): WindowHistoryEntry | null {
    const state = this.sources.get(source);
    if (!state) return null;
    const target = windowId ?? this.activeWindowId(source);
    if (target === null) return null;
    const entry = state.latestByWindowId.get(target);
    return entry ? { ...entry, window: cloneWindow(entry.window) } : null;
  }

  history(
    source: SessionPacketSource,
    options: { windowId?: number; limit?: number } = {},
  ): WindowHistoryEntry[] {
    const state = this.sources.get(source);
    if (!state) return [];
    const windowId = options.windowId ?? this.activeWindowId(source);
    const matching =
      windowId !== null
        ? state.history.filter((entry) => entry.windowId === windowId)
        : [...state.history];
    const limit = Math.max(1, Math.trunc(options.limit ?? 20));
    return matching.slice(-limit).map((entry) => ({
      ...entry,
      window: cloneWindow(entry.window),
    }));
  }

  historyWindowIds(source: SessionPacketSource): number[] {
    const state = this.sources.get(source);
    if (!state) return [];
    return [...new Set(state.history.map((entry) => entry.windowId))];
  }

  findSnapshot(
    source: SessionPacketSource,
    selector: { snapshotId?: number; sequence?: number },
  ): WindowHistoryEntry | null {
    const state = this.sources.get(source);
    if (!state) return null;
    if (selector.snapshotId !== undefined) {
      const entry = state.snapshotsById.get(selector.snapshotId);
      return entry ? { ...entry, window: cloneWindow(entry.window) } : null;
    }
    if (selector.sequence !== undefined) {
      for (let index = state.history.length - 1; index >= 0; index -= 1) {
        const entry = state.history[index];
        if (entry && entry.sequence === selector.sequence) {
          return { ...entry, window: cloneWindow(entry.window) };
        }
      }
      for (let index = state.history.length - 1; index >= 0; index -= 1) {
        const entry = state.history[index];
        if (entry && entry.sequence <= selector.sequence!) {
          return { ...entry, window: cloneWindow(entry.window) };
        }
      }
    }
    return null;
  }

  events(
    source: SessionPacketSource,
    options: {
      sinceSequence?: number;
      sinceMs?: number;
      windowId?: number;
      names?: string[];
      categories?: string[];
      limit?: number;
      order?: "oldest" | "newest";
    } = {},
  ): GuiEvent[] {
    const state = this.sources.get(source);
    if (!state) return [];
    let events = state.events.filter((event) => {
      if (options.sinceSequence !== undefined && event.sequence <= options.sinceSequence) {
        return false;
      }
      if (options.sinceMs !== undefined && event.timestamp < options.sinceMs) return false;
      if (options.windowId !== undefined && event.windowId !== options.windowId) return false;
      if (options.names && !options.names.includes(event.name)) return false;
      return options.categories?.includes(event.category) ?? true;
    });
    if (options.order === "newest") events = [...events].reverse();
    const limit = Math.max(1, Math.trunc(options.limit ?? 200));
    return events.slice(0, limit).map((event) => ({ ...event }));
  }

  currentDialog(source: SessionPacketSource): DialogRecord | null {
    const state = this.sources.get(source);
    return state?.dialog ? structuredCloneDialog(state.dialog) : null;
  }

  lastDialog(source: SessionPacketSource): DialogRecord | null {
    const state = this.sources.get(source);
    return state?.lastDialog ? structuredCloneDialog(state.lastDialog) : null;
  }

  hasSource(source: SessionPacketSource): boolean {
    return this.sources.has(source);
  }
}

function structuredCloneDialog(record: DialogRecord): DialogRecord {
  try {
    return structuredClone(record);
  } catch {
    return JSON.parse(JSON.stringify(record)) as DialogRecord;
  }
}
