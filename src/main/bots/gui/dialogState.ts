import { type DialogView, parseDialogView, simplifyNbtValue } from "@shared/minecraft";
import { renderComponentText } from "@/main/bots/itemSemantics";
import type { SessionPacketSource } from "@/main/bots/SessionPacketMonitor";

export interface DialogActionRecord {
  index: number;
  kind: "action" | "exit" | "notice" | "yes" | "no";
  label: string;
  tooltip: string | null;
  actionId: string | null;
  payload: unknown;
}

export interface DialogRecord {
  open: boolean;
  view: DialogView;
  actions: DialogActionRecord[];
  exitAction: DialogActionRecord | null;
  inputKeys: string[];
  actionIds: string[];
  labels: string[];
  raw: unknown;
  source: SessionPacketSource;
  timestamp: number;
  sequence: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function simplify(value: unknown): unknown {
  try {
    return simplifyNbtValue(value);
  } catch {
    return value;
  }
}

function unwrapDialogRecord(raw: unknown): Record<string, unknown> | null {
  let current = simplify(raw);
  for (let depth = 0; depth < 8; depth += 1) {
    const record = asRecord(current);
    if (!record) return null;
    if (
      record.title !== undefined ||
      record.body !== undefined ||
      record.actions !== undefined ||
      record.action !== undefined ||
      record.yes !== undefined ||
      record.no !== undefined ||
      record.exit_action !== undefined ||
      record.type !== undefined
    ) {
      return record;
    }
    if (record.data !== undefined) {
      current = simplify(record.data);
      continue;
    }
    if (record.dialog !== undefined) {
      current = simplify(record.dialog);
      continue;
    }
    return record;
  }
  return null;
}

const ID_KEYS = ["id", "actionId", "action_id", "clickId", "click_id"];
const PAYLOAD_KEYS = ["payload", "nbt", "data", "value"];

function findActionMetadata(
  value: unknown,
  depth = 0,
): { actionId: string | null; payload: unknown } {
  if (depth > 6 || value === null || value === undefined) {
    return { actionId: null, payload: undefined };
  }
  if (typeof value === "string") {
    return { actionId: value.trim() || null, payload: undefined };
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findActionMetadata(entry, depth + 1);
      if (found.actionId) return found;
    }
    return { actionId: null, payload: undefined };
  }
  if (!isRecord(value)) return { actionId: null, payload: undefined };
  for (const key of ID_KEYS) {
    const raw = value[key];
    if (typeof raw === "string" && raw.trim()) {
      let payload: unknown;
      for (const payloadKey of PAYLOAD_KEYS) {
        if (value[payloadKey] !== undefined) {
          payload = simplify(value[payloadKey]);
          break;
        }
      }
      return { actionId: raw.trim(), payload };
    }
  }
  for (const [key, entry] of Object.entries(value)) {
    if (key === "label" || key === "tooltip" || key === "width") continue;
    const found = findActionMetadata(entry, depth + 1);
    if (found.actionId) return found;
  }
  return { actionId: null, payload: undefined };
}

function actionFromButton(
  raw: unknown,
  index: number,
  kind: DialogActionRecord["kind"],
): DialogActionRecord {
  const button = asRecord(simplify(raw)) ?? {};
  const label = renderComponentText(button.label ?? button.text ?? button.title ?? "Button");
  const tooltipRaw = button.tooltip;
  const tooltip = tooltipRaw === undefined ? null : renderComponentText(tooltipRaw).text || null;
  const actionSource =
    button.action ?? button.click_event ?? button.clickEvent ?? button.custom_action ?? button;
  const metadata = findActionMetadata(actionSource);
  return {
    index,
    kind,
    label: label.text || label.motd || `Button ${index}`,
    tooltip,
    actionId: metadata.actionId,
    payload: metadata.payload,
  };
}

function actionsFromRecord(
  record: Record<string, unknown>,
  view: DialogView,
): { actions: DialogActionRecord[]; exitAction: DialogActionRecord | null } {
  const actions: DialogActionRecord[] = [];
  const shortType = view.type.split(":").pop() ?? view.type;
  if (shortType === "confirmation" || record.yes !== undefined || record.no !== undefined) {
    actions.push(actionFromButton(record.yes ?? {}, actions.length, "yes"));
    actions.push(actionFromButton(record.no ?? {}, actions.length, "no"));
  } else if (Array.isArray(record.actions)) {
    for (const entry of record.actions) {
      actions.push(actionFromButton(entry, actions.length, "action"));
    }
  } else if (record.action !== undefined) {
    actions.push(actionFromButton(record.action, actions.length, "notice"));
  }
  if (actions.length === 0) {
    for (const button of view.buttons) {
      actions.push({
        index: actions.length,
        kind: "notice",
        label: button.label,
        tooltip: button.tooltip,
        actionId: null,
        payload: undefined,
      });
    }
  }
  // Keep labels aligned with the parsed dialog view even when the raw button
  // shape was partially resolved (for example a server links dialog).
  for (let index = 0; index < Math.min(actions.length, view.buttons.length); index += 1) {
    const viewButton = view.buttons[index];
    if (viewButton && actions[index]) {
      actions[index]!.label = viewButton.label;
      actions[index]!.tooltip = viewButton.tooltip;
    }
  }
  const exitAction =
    record.exit_action !== undefined
      ? actionFromButton(record.exit_action, 0, "exit")
      : view.exitButton
        ? {
            index: 0,
            kind: "exit" as const,
            label: view.exitButton.label,
            tooltip: view.exitButton.tooltip,
            actionId: null,
            payload: undefined,
          }
        : null;
  return { actions, exitAction };
}

export function buildDialogRecord(input: {
  raw: unknown;
  source: SessionPacketSource;
  timestamp: number;
  sequence: number;
  open?: boolean;
}): DialogRecord | null {
  const view = parseDialogView(input.raw);
  if (!view) return null;
  const record = unwrapDialogRecord(input.raw) ?? {};
  const { actions, exitAction } = actionsFromRecord(record, view);
  const actionIds = [
    ...actions.map((action) => action.actionId).filter((id): id is string => Boolean(id)),
    ...(exitAction?.actionId ? [exitAction.actionId] : []),
  ];
  return {
    open: input.open ?? true,
    view,
    actions,
    exitAction,
    inputKeys: view.inputs.map((entry) => entry.key),
    actionIds,
    labels: [...actions.map((action) => action.label), ...(exitAction ? [exitAction.label] : [])],
    raw: simplify(input.raw),
    source: input.source,
    timestamp: input.timestamp,
    sequence: input.sequence,
  };
}
