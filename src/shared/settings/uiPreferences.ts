import { isRecord } from "@shared/validation/guards";

export const UI_SCALE_OPTIONS = [0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5] as const;

export type UiScaleOption = (typeof UI_SCALE_OPTIONS)[number];

export const DEFAULT_UI_SCALE: UiScaleOption = 1;

export const MIN_MONITOR_LIST_WIDTH = 320;
export const MAX_MONITOR_LIST_WIDTH = 720;

/**
 * Renderer-only interface preferences persisted with the other app
 * preferences. `monitorListWidth: null` uses the default 45% split.
 */
export interface UiPreferences {
  scale: number;
  monitorListWidth: number | null;
}

export function createDefaultUiPreferences(): UiPreferences {
  return { scale: DEFAULT_UI_SCALE, monitorListWidth: null };
}

export function isUiScaleOption(value: unknown): value is UiScaleOption {
  return typeof value === "number" && (UI_SCALE_OPTIONS as readonly number[]).includes(value);
}

/** Coerce persisted or untrusted values to a supported scale (nearest option). */
export function sanitizeUiScale(value: unknown): number {
  if (isUiScaleOption(value)) return value;
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_UI_SCALE;
  let nearest: UiScaleOption = DEFAULT_UI_SCALE;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const option of UI_SCALE_OPTIONS) {
    const distance = Math.abs(option - value);
    if (distance < nearestDistance) {
      nearest = option;
      nearestDistance = distance;
    }
  }
  return nearest;
}

/** Null keeps the default split; numbers clamp to whole pixels in the supported range. */
export function sanitizeMonitorListWidth(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.min(MAX_MONITOR_LIST_WIDTH, Math.max(MIN_MONITOR_LIST_WIDTH, Math.round(value)));
}

export function sanitizeUiPreferences(value: unknown): UiPreferences {
  if (!isRecord(value)) return createDefaultUiPreferences();
  return {
    scale: sanitizeUiScale(value.scale),
    monitorListWidth: sanitizeMonitorListWidth(value.monitorListWidth),
  };
}

export type ReadUiPreferencesResult =
  { ok: true; ui: UiPreferences } | { ok: false; message: string };

/** Strictly validate an RPC interface-preferences payload. */
export function readUiPreferencesInput(value: unknown): ReadUiPreferencesResult {
  if (!isRecord(value)) {
    return { ok: false, message: "Interface preferences are malformed." };
  }
  if (!isUiScaleOption(value.scale)) {
    return { ok: false, message: "Choose a supported interface scale between 75% and 150%." };
  }
  const { monitorListWidth } = value;
  if (monitorListWidth !== null) {
    if (
      typeof monitorListWidth !== "number" ||
      !Number.isInteger(monitorListWidth) ||
      monitorListWidth < MIN_MONITOR_LIST_WIDTH ||
      monitorListWidth > MAX_MONITOR_LIST_WIDTH
    ) {
      return {
        ok: false,
        message: `Keep the packet list width between ${MIN_MONITOR_LIST_WIDTH} and ${MAX_MONITOR_LIST_WIDTH} pixels.`,
      };
    }
  }
  return { ok: true, ui: { scale: value.scale, monitorListWidth } };
}
