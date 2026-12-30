import type { SessionPacketMonitor, SessionPacketSource } from "@/main/bots/SessionPacketMonitor";
import type { BotWindowSnapshot } from "@/main/bots/types";
import { buildDialogRecord, type DialogRecord } from "./dialogState";
import { type CaptureFilterInput, type CaptureListOptions, PacketCaptures } from "./PacketCaptures";
import type { GuiEvent } from "./packetSummary";
import { listWindowItems } from "./snapshotOps";
import { type WindowHistoryEntry, WindowTracker } from "./WindowTracker";

export interface FormattedWindowHistoryEntry extends WindowHistoryEntry {
  stateId: number | null;
  type: string;
  title: string;
  titleMotd: string;
  containerSlots: number;
  inventoryStart: number;
  inventoryEnd: number;
  hotbarStart: number;
  slots: BotWindowSnapshot["slots"];
  containerItems: ReturnType<typeof listWindowItems>;
  playerItems: ReturnType<typeof listWindowItems>;
  cursorItem: BotWindowSnapshot["cursorItem"];
}

interface ActionTimelineGroup {
  actionSequence: number;
  timestamp: number;
  name: string;
  summary: string;
  responses: Array<{
    sequence: number;
    timestamp: number;
    direction: string;
    name: string;
    summary: string;
  }>;
}

function formatHistoryEntry(entry: WindowHistoryEntry): FormattedWindowHistoryEntry {
  const window = entry.window;
  const containerItems = listWindowItems(window, "container");
  const playerItems = listWindowItems(window, "player");
  return {
    ...entry,
    stateId: window.stateId ?? null,
    type: window.type,
    title: window.title,
    titleMotd: window.titleMotd,
    containerSlots: window.containerSlots,
    inventoryStart: window.inventoryStart,
    inventoryEnd: window.inventoryEnd,
    hotbarStart: window.hotbarStart,
    slots: window.slots,
    containerItems,
    playerItems,
    cursorItem: window.cursorItem,
  };
}

function groupActions(events: readonly GuiEvent[]): ActionTimelineGroup[] {
  const groups: ActionTimelineGroup[] = [];
  let current: ActionTimelineGroup | null = null;
  for (const event of events) {
    if (event.direction === "outgoing" && event.category === "click") {
      current = {
        actionSequence: event.sequence,
        timestamp: event.timestamp,
        name: event.name,
        summary: event.summary,
        responses: [],
      };
      groups.push(current);
      continue;
    }
    if (!current || event.direction !== "incoming") continue;
    if (
      event.category === "window" ||
      event.category === "slot" ||
      event.category === "cursor" ||
      event.category === "dialog" ||
      event.category === "chat"
    ) {
      current.responses.push({
        sequence: event.sequence,
        timestamp: event.timestamp,
        direction: event.direction,
        name: event.name,
        summary: event.summary,
      });
    }
  }
  return groups;
}

/** Packet-derived session debugger: authoritative windows, history, timelines, dialogs, and captures. */
export class GuiDebugService {
  readonly tracker = new WindowTracker();
  readonly captures: PacketCaptures;
  private readonly unsubscribe: () => void;

  constructor(
    private readonly monitor: SessionPacketMonitor,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.captures = new PacketCaptures(this.now);
    this.unsubscribe = monitor.subscribe((update) => {
      this.tracker.handleMonitorUpdate(update);
      this.captures.handleMonitorUpdate(update);
    });
  }

  dispose(): void {
    this.unsubscribe();
  }

  authoritativeWindow(source: SessionPacketSource): FormattedWindowHistoryEntry | null {
    const entry = this.tracker.authoritativeWindow(source);
    return entry ? formatHistoryEntry(entry) : null;
  }

  latestWindow(source: SessionPacketSource, windowId?: number): FormattedWindowHistoryEntry | null {
    const entry = this.tracker.latestWindowEntry(source, windowId);
    return entry ? formatHistoryEntry(entry) : null;
  }

  windowHistory(
    source: SessionPacketSource,
    options: {
      windowId?: number;
      limit?: number;
      order?: "oldest" | "newest";
      sinceMs?: number;
    } = {},
  ): {
    source: SessionPacketSource;
    windowId: number | null;
    windowIds: number[];
    total: number;
    snapshots: FormattedWindowHistoryEntry[];
  } {
    const windowId = options.windowId ?? this.tracker.activeWindowId(source);
    const entries = this.tracker.history(source, {
      ...(windowId !== null ? { windowId } : {}),
      limit: 400,
    });
    const filtered =
      options.sinceMs !== undefined
        ? entries.filter((entry) => entry.timestamp >= options.sinceMs!)
        : entries;
    const ordered = options.order === "newest" ? [...filtered].reverse() : filtered;
    const limit = Math.max(1, Math.trunc(options.limit ?? 20));
    return {
      source,
      windowId,
      windowIds: this.tracker.historyWindowIds(source),
      total: filtered.length,
      snapshots: ordered.slice(0, limit).map(formatHistoryEntry),
    };
  }

  findHistoryEntry(
    source: SessionPacketSource,
    selector: { snapshotId?: number; sequence?: number },
  ): FormattedWindowHistoryEntry | null {
    const entry = this.tracker.findSnapshot(source, selector);
    return entry ? formatHistoryEntry(entry) : null;
  }

  currentDialog(source: SessionPacketSource): DialogRecord | null {
    return this.tracker.currentDialog(source);
  }

  lastDialog(source: SessionPacketSource): DialogRecord | null {
    return this.tracker.lastDialog(source) ?? this.currentDialog(source);
  }

  fallbackDialog(source: SessionPacketSource, view: unknown): DialogRecord | null {
    return buildDialogRecord({
      raw: view,
      source,
      timestamp: this.now(),
      sequence: this.monitor.latestSequence,
      open: true,
    });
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
    return this.tracker.events(source, options);
  }

  actionTimeline(
    source: SessionPacketSource,
    options: {
      sinceSequence?: number;
      sinceMs?: number;
      windowId?: number;
      names?: string[];
      limit?: number;
      order?: "oldest" | "newest";
    } = {},
  ): { events: GuiEvent[]; actions: ActionTimelineGroup[] } {
    const allEvents = this.tracker.events(source, {
      ...(options.sinceSequence !== undefined ? { sinceSequence: options.sinceSequence } : {}),
      ...(options.sinceMs !== undefined ? { sinceMs: options.sinceMs } : {}),
      ...(options.windowId !== undefined ? { windowId: options.windowId } : {}),
      ...(options.names !== undefined ? { names: options.names } : {}),
      limit: 3000,
      order: "oldest",
    });
    const actions = groupActions(allEvents);
    const limitedEvents =
      options.order === "newest"
        ? [...allEvents].reverse().slice(0, Math.max(1, Math.trunc(options.limit ?? 200)))
        : allEvents.slice(-Math.max(1, Math.trunc(options.limit ?? 200)));
    const actionLimit = Math.max(1, Math.trunc(options.limit ?? 200));
    return {
      events: limitedEvents,
      actions:
        options.order === "newest" ? actions.slice(0, actionLimit) : actions.slice(-actionLimit),
    };
  }

  startCapture(input: CaptureFilterInput & { label?: string }): Record<string, unknown> {
    return this.captures.start(input);
  }

  stopCapture(captureId?: string): Record<string, unknown> {
    return this.captures.stop(captureId);
  }

  getCapture(captureId?: string, options: CaptureListOptions = {}): Record<string, unknown> {
    return this.captures.get(captureId, options);
  }
}
