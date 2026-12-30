import { asRecord, field, finiteNumber, recordOf, type UnknownRecord } from "./fields";
import { simplifyNbtValue } from "./nbt";
import { toBoolean } from "./style";
import { componentToTextAndMotd, parseLegacyRuns, runsToMotd } from "./text";

interface DialogBodyView {
  kind: "text" | "item";
  text: string;
  textMotd: string;
  itemId?: string;
  itemCount?: number;
  width?: number | null;
}

interface DialogInputOptionView {
  id: string;
  label: string;
  labelMotd: string;
  initial: boolean;
}

interface DialogInputView {
  type: string;
  key: string;
  label: string;
  labelMotd: string;
  labelVisible: boolean;
  initial: boolean | number | string | null;
  valueText: string;
  valueMotd: string;
  maxLength: number | null;
  width: number | null;
  start: number | null;
  end: number | null;
  step: number | null;
  options: DialogInputOptionView[];
}

interface DialogButtonView {
  label: string;
  labelMotd: string;
  tooltip: string | null;
  tooltipMotd: string | null;
  width: number | null;
}

export interface DialogView {
  type: string;
  title: string;
  titleMotd: string;
  body: DialogBodyView[];
  inputs: DialogInputView[];
  buttons: DialogButtonView[];
  exitButton: DialogButtonView | null;
  columns: number;
  buttonWidth: number | null;
  canCloseWithEscape: boolean;
  pause: boolean;
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  return toBoolean(value) ?? fallback;
}

function textOf(value: unknown): { text: string; motd: string } {
  const { text, motd } = componentToTextAndMotd(value);
  return { text, motd };
}

function plainInputMotd(value: string): string {
  return runsToMotd(parseLegacyRuns(value));
}

export function normalizeDialogType(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "minecraft:notice";
  const trimmed = value.trim();
  return trimmed.includes(":") ? trimmed : `minecraft:${trimmed}`;
}

function humanizeDialogType(type: string): string {
  const name = type.split(":").pop() ?? type;
  return name
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function normalizeInputType(value: unknown): string {
  const type = typeof value === "string" ? value.trim() : "text";
  const bare = type.split(":").pop() ?? type;
  return bare || "text";
}

function parseButton(raw: unknown): DialogButtonView | null {
  const record = recordOf(raw);
  if (!record) return null;
  const labelSource = field(record, "label", "text", "title");
  const label = textOf(labelSource ?? "Button");
  const tooltipSource = field(record, "tooltip");
  const tooltip = tooltipSource === undefined ? null : textOf(tooltipSource);
  return {
    label: label.text,
    labelMotd: label.motd,
    tooltip: tooltip?.text ?? null,
    tooltipMotd: tooltip?.motd ?? null,
    width: finiteNumber(field(record, "width")),
  };
}

function parseBodyEntry(raw: unknown): DialogBodyView | null {
  const simplified = simplifyNbtValue(raw);
  const record = asRecord(simplified);
  if (!record) {
    const text = textOf(simplified);
    if (!text.text && !text.motd) return null;
    return { kind: "text", text: text.text, textMotd: text.motd, width: null };
  }

  const itemRecord = recordOf(field(record, "item"));
  const rawType = typeof record.type === "string" ? record.type.toLowerCase() : "";
  if (itemRecord || rawType.includes("item")) {
    const itemIdRaw =
      itemRecord?.id ?? itemRecord?.item ?? itemRecord?.itemId ?? itemRecord?.name ?? "";
    const itemId =
      typeof itemIdRaw === "string" && itemIdRaw.trim() ? itemIdRaw.trim() : "minecraft:stone";
    const itemCount = Math.max(1, Math.trunc(finiteNumber(itemRecord?.count) ?? 1));
    const descriptionSource = field(record, "description", "contents", "text");
    const description = descriptionSource === undefined ? itemId : descriptionSource;
    const text = textOf(description);
    return {
      kind: "item",
      text: text.text,
      textMotd: text.motd,
      itemId,
      itemCount,
      width: finiteNumber(field(record, "width")),
    };
  }

  if (record.contents !== undefined) {
    const text = textOf(record.contents);
    return {
      kind: "text",
      text: text.text,
      textMotd: text.motd,
      width: finiteNumber(field(record, "width")),
    };
  }

  const text = textOf(record);
  if (!text.text && !text.motd) return null;
  return {
    kind: "text",
    text: text.text,
    textMotd: text.motd,
    width: finiteNumber(field(record, "width")),
  };
}

function parseInput(raw: unknown): DialogInputView | null {
  const record = recordOf(raw);
  if (!record) return null;
  const type = normalizeInputType(field(record, "type"));
  const keyRaw = field(record, "key");
  const key = typeof keyRaw === "string" ? keyRaw : keyRaw !== undefined ? String(keyRaw) : "value";
  const labelSource = field(record, "label");
  const label = textOf(labelSource ?? key);
  const labelVisible = booleanValue(field(record, "label_visible"), true);
  const initialRaw = field(record, "initial");
  const maxLength = finiteNumber(field(record, "max_length", "maxLength"));
  const width = finiteNumber(field(record, "width"));
  const start = finiteNumber(field(record, "start"));
  const end = finiteNumber(field(record, "end"));
  const step = finiteNumber(field(record, "step"));
  const options: DialogInputOptionView[] = [];

  let initial: boolean | number | string | null = null;
  let valueText: string;

  if (type === "boolean") {
    const initialBool = booleanValue(initialRaw, false);
    initial = initialBool;
    const onTrue = textOf(field(record, "on_true", "onTrue") ?? "True");
    const onFalse = textOf(field(record, "on_false", "onFalse") ?? "False");
    options.push(
      {
        id: "true",
        label: onTrue.text,
        labelMotd: onTrue.motd,
        initial: initialBool,
      },
      {
        id: "false",
        label: onFalse.text,
        labelMotd: onFalse.motd,
        initial: !initialBool,
      },
    );
    valueText = (initialBool ? onTrue.text : onFalse.text) || String(initialBool);
  } else if (type === "single_option") {
    const rawOptions = field(record, "options");
    const list = Array.isArray(rawOptions) ? rawOptions : [];
    let initialId: string | null = null;
    for (const entry of list) {
      const option = recordOf(entry);
      if (!option) continue;
      const idRaw = field(option, "id");
      const id = typeof idRaw === "string" ? idRaw : idRaw !== undefined ? String(idRaw) : "option";
      const display = textOf(field(option, "display", "label", "text") ?? id);
      const isInitial = booleanValue(field(option, "initial"), false);
      if (isInitial && initialId === null) initialId = id;
      options.push({ id, label: display.text, labelMotd: display.motd, initial: isInitial });
    }
    if (initialId === null && options.length > 0) {
      initialId = options[0]!.id;
      options[0]!.initial = true;
    }
    initial = initialId;
    const selected = options.find((option) => option.id === initialId);
    valueText = selected?.label ?? initialId ?? "";
  } else if (type === "number_range") {
    const initialNumber = finiteNumber(initialRaw) ?? start ?? 0;
    initial = initialNumber;
    valueText = String(initialNumber);
  } else {
    const initialString =
      typeof initialRaw === "string"
        ? initialRaw
        : initialRaw !== undefined && initialRaw !== null
          ? String(initialRaw)
          : "";
    initial = initialString;
    valueText = initialString;
  }

  return {
    type,
    key,
    label: label.text,
    labelMotd: label.motd,
    labelVisible,
    initial,
    valueText,
    valueMotd: plainInputMotd(valueText),
    maxLength,
    width,
    start,
    end,
    step,
    options,
  };
}

function unwrapDialogHolder(raw: unknown): UnknownRecord | null {
  const simplified = simplifyNbtValue(raw);
  const outer = asRecord(simplified);
  if (!outer) return null;
  if (outer.title !== undefined || outer.body !== undefined || outer.type !== undefined) {
    return outer;
  }
  // show_dialog wrapper: { dialog: <holder> }; registryEntryHolder inline data:
  // { dialog?: n } (registry id) or { data: <dialog NBT> }.
  if (outer.data !== undefined) return unwrapDialogHolder(outer.data);
  if (outer.dialog !== undefined) return unwrapDialogHolder(outer.dialog);
  return outer;
}

/**
 * Parse a dialog NBT payload (inline anonymous compound, registry holder with
 * inline data, or a show_dialog packet wrapper) into a version-agnostic view.
 * Returns null when the packet only references a registry id we cannot resolve.
 */
export function parseDialogView(raw: unknown): DialogView | null {
  const record = unwrapDialogHolder(raw);
  if (!record) return null;
  if (record.dialogId !== undefined && record.title === undefined && record.body === undefined) {
    // Registry id holder without inline data.
    return null;
  }
  const hasDialogShape =
    record.type !== undefined ||
    record.title !== undefined ||
    record.external_title !== undefined ||
    record.body !== undefined ||
    record.inputs !== undefined ||
    record.action !== undefined ||
    record.actions !== undefined ||
    record.yes !== undefined ||
    record.no !== undefined ||
    record.exit_action !== undefined;
  if (!hasDialogShape) return null;

  let type = normalizeDialogType(field(record, "type"));
  if (record.type === undefined) {
    if (field(record, "yes") !== undefined || field(record, "no") !== undefined) {
      type = "minecraft:confirmation";
    } else if (Array.isArray(field(record, "actions"))) {
      type = "minecraft:multi_action";
    } else if (
      field(record, "exit_action") !== undefined &&
      field(record, "columns") !== undefined
    ) {
      type = "minecraft:server_links";
    } else {
      type = "minecraft:notice";
    }
  }
  const shortType = type.split(":").pop() ?? type;
  const defaultTitle = humanizeDialogType(type);
  const titleSource = field(record, "title", "external_title");
  const title = textOf(titleSource ?? defaultTitle);

  const rawBody = field(record, "body");
  const rawBodyEntries = Array.isArray(rawBody)
    ? rawBody
    : rawBody !== undefined && rawBody !== null
      ? [rawBody]
      : [];
  const body: DialogBodyView[] = [];
  for (const entry of rawBodyEntries) {
    const parsed = parseBodyEntry(entry);
    if (parsed) body.push(parsed);
  }

  const rawInputs = field(record, "inputs");
  const inputs: DialogInputView[] = [];
  if (Array.isArray(rawInputs)) {
    for (const entry of rawInputs) {
      const parsed = parseInput(entry);
      if (parsed) inputs.push(parsed);
    }
  }

  const buttons: DialogButtonView[] = [];
  const action = record.action;
  if (action && typeof action === "object" && !Array.isArray(action)) {
    const parsed = parseButton(action);
    if (parsed) buttons.push(parsed);
  }
  if (shortType === "confirmation" || record.yes !== undefined || record.no !== undefined) {
    const yes = parseButton(field(record, "yes") ?? { label: { translate: "gui.yes" } });
    const no = parseButton(field(record, "no") ?? { label: { translate: "gui.no" } });
    if (yes) buttons.push(yes);
    if (no) buttons.push(no);
  }
  const rawActions = field(record, "actions");
  if (Array.isArray(rawActions)) {
    for (const entry of rawActions) {
      const parsed = parseButton(entry);
      if (parsed) buttons.push(parsed);
    }
  }
  let exitButton: DialogButtonView | null = null;
  if (record.exit_action && typeof record.exit_action === "object") {
    exitButton = parseButton(record.exit_action);
  }
  if (buttons.length === 0 && (shortType === "notice" || shortType === "server_links")) {
    buttons.push({
      label: "OK",
      labelMotd: "OK",
      tooltip: null,
      tooltipMotd: null,
      width: null,
    });
  }

  const columnsRaw = finiteNumber(field(record, "columns"));
  const columns =
    columnsRaw !== null && columnsRaw >= 1
      ? Math.max(1, Math.min(8, Math.trunc(columnsRaw)))
      : shortType === "confirmation" || shortType === "multi_action"
        ? 2
        : 1;
  const buttonWidth = finiteNumber(field(record, "button_width", "buttonWidth"));
  const canCloseWithEscape = booleanValue(field(record, "can_close_with_escape"), true);
  const pause = booleanValue(field(record, "pause"), false);

  return {
    type,
    title: title.text,
    titleMotd: title.motd,
    body,
    inputs,
    buttons,
    exitButton,
    columns,
    buttonWidth,
    canCloseWithEscape,
    pause,
  };
}
