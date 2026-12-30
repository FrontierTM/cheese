import type { SessionPacketSource } from "@/main/bots/SessionPacketMonitor";
import type {
  BotInventorySnapshot,
  BotItemStack,
  BotScoreboardState,
  BotWindowSnapshot,
} from "@/main/bots/types";
import { diffWindowSnapshots, type WindowSnapshotDiff } from "./snapshotOps";

interface ActionSnapshot {
  id: number;
  timestamp: number;
  sequence: number;
  source: SessionPacketSource;
  label: string | null;
  windowOpen: boolean;
  stateId: number | null;
  window: BotWindowSnapshot | null;
  inventory: BotInventorySnapshot;
  cursorItem: BotItemStack | null;
  scoreboard: BotScoreboardState;
}

interface InventorySlotChange {
  inventorySlot: number;
  windowSlot: number | null;
  kind: "added" | "removed" | "changed";
  before: BotItemStack | null;
  after: BotItemStack | null;
}

interface ActionSnapshotDiff {
  changed: boolean;
  from: { id: number; timestamp: number; label: string | null };
  to: { id: number; timestamp: number; label: string | null };
  window: WindowSnapshotDiff;
  inventory: { changed: boolean; slots: InventorySlotChange[] };
  cursor: { before: BotItemStack | null; after: BotItemStack | null; changed: boolean };
  scoreboard: { before: BotScoreboardState; after: BotScoreboardState; changed: boolean };
  summary: string[];
}

function sameItem(left: BotItemStack | null, right: BotItemStack | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return JSON.stringify(left) === JSON.stringify(right);
}

function diffInventory(
  before: BotInventorySnapshot,
  after: BotInventorySnapshot,
): InventorySlotChange[] {
  const slotCount = Math.max(before.slots.length, after.slots.length);
  const changes: InventorySlotChange[] = [];
  for (let slot = 0; slot < slotCount; slot += 1) {
    const left = before.slots[slot] ?? null;
    const right = after.slots[slot] ?? null;
    if (sameItem(left, right)) continue;
    changes.push({
      inventorySlot: slot,
      windowSlot: right?.windowSlot ?? left?.windowSlot ?? null,
      kind: left === null ? "added" : right === null ? "removed" : "changed",
      before: left,
      after: right,
    });
  }
  return changes;
}

export function diffActionSnapshots(
  before: ActionSnapshot,
  after: ActionSnapshot,
): ActionSnapshotDiff {
  const windowDiff = diffWindowSnapshots(
    before.window,
    after.window,
    before.windowOpen,
    after.windowOpen,
  );
  const inventorySlots = diffInventory(before.inventory, after.inventory);
  const cursorChanged = !sameItem(before.cursorItem, after.cursorItem);
  const scoreboardChanged = JSON.stringify(before.scoreboard) !== JSON.stringify(after.scoreboard);
  const summary: string[] = [...windowDiff.summary];
  if (inventorySlots.length > 0) summary.push(`${inventorySlots.length} inventory slot(s) changed`);
  if (cursorChanged) summary.push("cursor item changed");
  if (scoreboardChanged) summary.push("scoreboard changed");
  return {
    changed: windowDiff.changed || inventorySlots.length > 0 || cursorChanged || scoreboardChanged,
    from: { id: before.id, timestamp: before.timestamp, label: before.label },
    to: { id: after.id, timestamp: after.timestamp, label: after.label },
    window: windowDiff,
    inventory: { changed: inventorySlots.length > 0, slots: inventorySlots },
    cursor: {
      before: before.cursorItem,
      after: after.cursorItem,
      changed: cursorChanged,
    },
    scoreboard: {
      before: before.scoreboard,
      after: after.scoreboard,
      changed: scoreboardChanged,
    },
    summary,
  };
}

/** Bounded in-memory store for snapshot_window / diff_snapshot auditing. */
export class ActionSnapshotStore {
  private readonly snapshots = new Map<number, ActionSnapshot>();
  private nextId = 1;

  constructor(private readonly maxSnapshots = 100) {}

  create(input: Omit<ActionSnapshot, "id" | "timestamp"> & { timestamp?: number }): ActionSnapshot {
    const snapshot: ActionSnapshot = {
      ...input,
      id: this.nextId++,
      timestamp: input.timestamp ?? Date.now(),
      window: input.window ? structuredClone(input.window) : null,
      inventory: structuredClone(input.inventory),
      cursorItem: input.cursorItem ? structuredClone(input.cursorItem) : null,
      scoreboard: structuredClone(input.scoreboard),
    };
    this.snapshots.set(snapshot.id, snapshot);
    while (this.snapshots.size > this.maxSnapshots) {
      const oldest = this.snapshots.keys().next().value as number | undefined;
      if (oldest === undefined) break;
      this.snapshots.delete(oldest);
    }
    return structuredClone(snapshot);
  }

  get(id?: number): ActionSnapshot | null {
    if (this.snapshots.size === 0) return null;
    if (id === undefined) {
      const ids = [...this.snapshots.keys()];
      const latest = ids[ids.length - 1];
      return latest === undefined ? null : structuredClone(this.snapshots.get(latest)!);
    }
    const snapshot = this.snapshots.get(id);
    return snapshot ? structuredClone(snapshot) : null;
  }

  latest(): ActionSnapshot | null {
    return this.get();
  }

  previousOf(id?: number): ActionSnapshot | null {
    const entries = [...this.snapshots.values()];
    if (entries.length === 0) return null;
    if (id === undefined) {
      const previous = entries[entries.length - 2];
      return previous ? structuredClone(previous) : null;
    }
    const index = entries.findIndex((entry) => entry.id === id);
    const previous = index > 0 ? entries[index - 1] : undefined;
    return previous ? structuredClone(previous) : null;
  }
}
