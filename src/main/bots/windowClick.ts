import { loadVersionData, supportsFeature } from "@/main/protocol/catalog";

export interface ClickSlotOverrides {
  /** Explicit window state id for protocol-vs-plugin isolation. */
  stateId?: number;
  /** Explicit changedSlots array (already in the version's wire/decoded shape). */
  changedSlots?: unknown;
  /** Explicit cursorItem prediction (raw protocol slot value). */
  cursorItem?: unknown;
}

export interface BuildWindowClickPacketInput {
  version: string;
  window: Record<string, any>;
  slot: number;
  mouseButton: number;
  mode: number;
  actionId: number;
  stateId: number;
  registry: unknown;
  itemFactory: (registry: unknown) => any;
  overrides?: ClickSlotOverrides;
}

export interface BuiltWindowClickPacket {
  name: "window_click";
  params: Record<string, unknown>;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function normalizeChangedSlotsOverride(
  value: unknown,
  normalizeSlot: (slot: unknown) => unknown,
): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((entry) => {
    if (!entry || typeof entry !== "object") return entry;
    const next = { ...(entry as Record<string, unknown>) };
    if ("item" in next) next.item = normalizeSlot(next.item);
    return next;
  });
}

function fieldAcceptsNullSlot(version: string, fieldName: "cursorItem"): boolean {
  try {
    const data = loadVersionData(version);
    const protocol = data.protocol as unknown as Record<string, any>;
    const definition = protocol.play?.toServer?.types?.packet_window_click;
    const fields = Array.isArray(definition?.[1]) ? definition[1] : [];
    for (const field of fields) {
      if (!field || typeof field !== "object") continue;
      const name =
        (field as { name?: unknown }).name ?? (Array.isArray(field) ? field[0] : undefined);
      if (name !== fieldName) continue;
      const type =
        (field as { type?: unknown }).type ?? (Array.isArray(field) ? field[1] : undefined);
      return Array.isArray(type) && type[0] === "option";
    }
  } catch {
    // Fall through to the legacy required-slot representation.
  }
  return false;
}

/**
 * Build the exact serverbound `window_click` payload for a slot click.
 * Supports deliberate stateId / changedSlots / cursor predictions so callers can
 * isolate protocol fields from plugin logic.
 */
export function buildWindowClickPacket(input: BuildWindowClickPacketInput): BuiltWindowClickPacket {
  const { window, slot, mouseButton, mode, overrides } = input;
  const Item = input.itemFactory(input.registry);
  const version = input.version;
  const click = {
    slot,
    mouseButton,
    mode,
    id: input.actionId,
    windowId: window.id,
    item: slot === -999 ? null : window.slots?.[slot],
  };
  let changedSlots: Array<{ location: number; item: unknown }> = [];
  if (supportsFeature(version, "transactionPacketExists")) {
    changedSlots = [];
  } else if (typeof window.acceptClick === "function" && mode !== 5 && mode !== 6) {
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
  const acceptsNullCursor = fieldAcceptsNullSlot(version, "cursorItem");
  const normalizeSlotOverride = (slot: unknown): unknown => {
    if (slot === null || slot === undefined) {
      return acceptsNullCursor ? null : Item.toNotch(null);
    }
    return slot;
  };
  const finalChangedSlots =
    overrides?.changedSlots !== undefined
      ? normalizeChangedSlotsOverride(overrides.changedSlots, normalizeSlotOverride)
      : changedSlots;
  const predictedCursor =
    overrides?.cursorItem !== undefined
      ? normalizeSlotOverride(overrides.cursorItem)
      : Item.toNotch(window.selectedItem);

  if (supportsFeature(version, "stateIdUsed")) {
    const windowId = finite(window.id) ? Math.trunc(window.id) : 0;
    return {
      name: "window_click",
      params: {
        windowId,
        stateId: overrides?.stateId !== undefined ? overrides.stateId : input.stateId,
        slot,
        mouseButton,
        mode,
        changedSlots: finalChangedSlots,
        cursorItem: predictedCursor,
      },
    };
  }
  if (supportsFeature(version, "actionIdUsed")) {
    const emptyForQuickMove = supportsFeature(version, "quickMoveClickSendsEmptyItem");
    const item = mode === 2 || mode === 4 || (mode === 1 && emptyForQuickMove) ? null : click.item;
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
      changedSlots: finalChangedSlots,
      cursorItem: predictedCursor,
    },
  };
}
