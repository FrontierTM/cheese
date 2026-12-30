import { flattenSearchText, hasNestedKey } from "@/main/bots/itemSemantics";
import type { BotItemStack, BotWindowSnapshot } from "@/main/bots/types";

interface WindowItemEntry {
  slot: number;
  inventorySlot?: number;
  item: BotItemStack;
}

interface WindowSlotChange {
  slot: number;
  region: "container" | "player" | "unknown";
  kind: "added" | "removed" | "changed";
  before: BotItemStack | null;
  after: BotItemStack | null;
}

export interface WindowSnapshotDiff {
  changed: boolean;
  stateId: { before: number | null; after: number | null; changed: boolean; advanced: boolean };
  title: { before: string; after: string; changed: boolean };
  type: { before: string; after: string; changed: boolean };
  open: { before: boolean; after: boolean; changed: boolean };
  cursor: {
    before: BotItemStack | null;
    after: BotItemStack | null;
    changed: boolean;
  };
  slots: WindowSlotChange[];
  containerChanges: WindowSlotChange[];
  playerChanges: WindowSlotChange[];
  summary: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function inventoryIndexForWindowSlot(
  window: Pick<BotWindowSnapshot, "inventoryStart">,
  slot: number,
): number | null {
  if (slot >= window.inventoryStart && slot < window.inventoryStart + 36) {
    return 9 + (slot - window.inventoryStart);
  }
  return null;
}

export function windowSlotForInventoryIndex(
  window: Pick<BotWindowSnapshot, "inventoryStart">,
  inventorySlot: number,
): number | null {
  if (inventorySlot >= 9 && inventorySlot <= 44) {
    return window.inventoryStart + (inventorySlot - 9);
  }
  return null;
}

export function withItemIndices(
  item: BotItemStack | null,
  window: Pick<BotWindowSnapshot, "inventoryStart">,
  windowSlot: number,
): BotItemStack | null {
  if (!item) return null;
  const inventorySlot = inventoryIndexForWindowSlot(window, windowSlot);
  return {
    ...item,
    slot: windowSlot,
    windowSlot,
    ...(inventorySlot !== null ? { inventorySlot } : {}),
  };
}

export function listWindowItems(
  window: BotWindowSnapshot,
  region: "all" | "container" | "player" = "all",
): WindowItemEntry[] {
  const entries: WindowItemEntry[] = [];
  const containerEnd = Math.min(window.inventoryStart, window.slots.length);
  for (let slot = 0; slot < window.slots.length; slot += 1) {
    const inContainer = slot < containerEnd;
    if (region === "container" && !inContainer) continue;
    if (region === "player" && inContainer) continue;
    const raw = window.slots[slot] ?? null;
    if (!raw) continue;
    const item = withItemIndices(raw, window, slot);
    if (!item) continue;
    const inventorySlot = inventoryIndexForWindowSlot(window, slot);
    entries.push({
      slot,
      ...(inventorySlot !== null ? { inventorySlot } : {}),
      item,
    });
  }
  return entries;
}

function windowRegionForSlot(
  window: Pick<BotWindowSnapshot, "inventoryStart">,
  slot: number,
): "container" | "player" | "unknown" {
  if (slot < 0) return "unknown";
  return slot < window.inventoryStart ? "container" : "player";
}

export function windowFingerprint(window: BotWindowSnapshot | null): string {
  if (!window) return "closed";
  return JSON.stringify({
    id: window.id,
    type: window.type,
    title: window.title,
    titleMotd: window.titleMotd,
    stateId: window.stateId ?? null,
    inventoryStart: window.inventoryStart,
    hotbarStart: window.hotbarStart,
    cursorItem: window.cursorItem,
    slots: window.slots,
  });
}

function sameItem(left: BotItemStack | null, right: BotItemStack | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return JSON.stringify(left) === JSON.stringify(right);
}

export function diffWindowSnapshots(
  before: BotWindowSnapshot | null,
  after: BotWindowSnapshot | null,
  openBefore = before !== null,
  openAfter = after !== null,
): WindowSnapshotDiff {
  const slotCount = Math.max(before?.slots.length ?? 0, after?.slots.length ?? 0);
  const slots: WindowSlotChange[] = [];
  const layout = after ?? before;
  for (let slot = 0; slot < slotCount; slot += 1) {
    const left = before?.slots[slot] ?? null;
    const right = after?.slots[slot] ?? null;
    if (sameItem(left, right)) continue;
    slots.push({
      slot,
      region: layout
        ? windowRegionForSlot(layout, slot)
        : ("unknown" as WindowSlotChange["region"]),
      kind: left === null ? "added" : right === null ? "removed" : "changed",
      before: left,
      after: right,
    });
  }
  const containerChanges = slots.filter((change) => change.region === "container");
  const playerChanges = slots.filter((change) => change.region === "player");
  const stateIdBefore = before?.stateId ?? null;
  const stateIdAfter = after?.stateId ?? null;
  const stateIdChanged = stateIdBefore !== stateIdAfter;
  const stateIdAdvanced =
    stateIdBefore !== null && stateIdAfter !== null && stateIdAfter > stateIdBefore;
  const titleBefore = before?.title ?? "";
  const titleAfter = after?.title ?? "";
  const titleChanged = titleBefore !== titleAfter;
  const typeBefore = before?.type ?? "";
  const typeAfter = after?.type ?? "";
  const typeChanged = typeBefore !== typeAfter;
  const cursorChanged = !sameItem(before?.cursorItem ?? null, after?.cursorItem ?? null);
  const openChanged = openBefore !== openAfter;
  const summary: string[] = [];
  if (stateIdChanged) {
    summary.push(`stateId ${stateIdBefore ?? "?"} -> ${stateIdAfter ?? "?"}`);
  }
  if (titleChanged) summary.push(`title "${titleBefore}" -> "${titleAfter}"`);
  if (typeChanged) summary.push(`type ${typeBefore} -> ${typeAfter}`);
  if (openChanged) summary.push(openAfter ? "window opened" : "window closed");
  if (cursorChanged) summary.push("cursor item changed");
  if (containerChanges.length > 0) {
    summary.push(`${containerChanges.length} container slot(s) changed`);
  }
  if (playerChanges.length > 0) {
    summary.push(`${playerChanges.length} player slot(s) changed`);
  }
  return {
    changed:
      slots.length > 0 ||
      stateIdChanged ||
      titleChanged ||
      typeChanged ||
      cursorChanged ||
      openChanged,
    stateId: {
      before: stateIdBefore,
      after: stateIdAfter,
      changed: stateIdChanged,
      advanced: stateIdAdvanced,
    },
    title: { before: titleBefore, after: titleAfter, changed: titleChanged },
    type: { before: typeBefore, after: typeAfter, changed: typeChanged },
    open: { before: openBefore, after: openAfter, changed: openChanged },
    cursor: {
      before: before?.cursorItem ?? null,
      after: after?.cursorItem ?? null,
      changed: cursorChanged,
    },
    slots,
    containerChanges,
    playerChanges,
    summary,
  };
}

function itemSearchText(item: BotItemStack): string {
  return [
    item.name,
    item.displayName,
    item.customName ?? "",
    ...item.lore,
    flattenSearchText(item.customData),
    flattenSearchText(item.pdc),
  ].join("\n");
}

export function itemMatchesText(item: BotItemStack | null, query: string): boolean {
  if (!item) return false;
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return itemSearchText(item).toLowerCase().includes(needle);
}

export function itemMatchesLore(item: BotItemStack | null, query: string): boolean {
  if (!item) return false;
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return item.lore.join("\n").toLowerCase().includes(needle);
}

export function itemMatchesPdcKey(item: BotItemStack | null, key: string): boolean {
  if (!item) return false;
  return hasNestedKey(item.pdc, key) || hasNestedKey(item.customData, key);
}

export function describeItemSemantics(
  item: BotItemStack,
): BotItemStack & { loreText: string; pdcKeys: string[] } {
  return {
    ...item,
    loreText: item.lore.join("\n"),
    pdcKeys: collectLeafKeys(item.pdc),
  };
}

function collectLeafKeys(value: unknown, depth = 0): string[] {
  if (depth > 6 || value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    return value.flatMap((entry) => collectLeafKeys(entry, depth + 1));
  }
  if (isRecord(value)) {
    const keys: string[] = [];
    for (const [key, entry] of Object.entries(value)) {
      keys.push(key);
      if (isRecord(entry) || Array.isArray(entry)) {
        keys.push(...collectLeafKeys(entry, depth + 1));
      }
    }
    return [...new Set(keys)];
  }
  return [];
}
