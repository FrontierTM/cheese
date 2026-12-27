import { MAX_MONITOR_LIST_WIDTH, MIN_MONITOR_LIST_WIDTH } from "@shared/settings/uiPreferences";

export const MONITOR_SPLIT_HANDLE_WIDTH = 7;
export const MONITOR_MIN_DETAIL_WIDTH = 360;
export const MONITOR_DEFAULT_SPLIT_RATIO = 0.45;
export const MONITOR_SPLIT_KEYBOARD_STEP = 24;

export interface MonitorSplitBounds {
  min: number;
  max: number;
}

/** Allowed packet-list width range for a measured split container. */
export function monitorSplitBounds(containerWidth: number): MonitorSplitBounds {
  const available = Math.max(0, Math.floor(containerWidth) - MONITOR_SPLIT_HANDLE_WIDTH);
  const max = Math.min(MAX_MONITOR_LIST_WIDTH, Math.max(0, available - MONITOR_MIN_DETAIL_WIDTH));
  const min = Math.min(MIN_MONITOR_LIST_WIDTH, max);
  return { min, max };
}

export function clampMonitorListWidth(width: number, containerWidth: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(containerWidth) || containerWidth <= 0) {
    return MIN_MONITOR_LIST_WIDTH;
  }
  const { min, max } = monitorSplitBounds(containerWidth);
  return Math.round(Math.min(Math.max(width, min), max));
}

export function defaultMonitorListWidth(containerWidth: number): number {
  return clampMonitorListWidth(containerWidth * MONITOR_DEFAULT_SPLIT_RATIO, containerWidth);
}

/** Resolve a persisted pixel width (or null/default) to a clamped list width. */
export function resolveMonitorListWidth(
  preferredWidth: number | null,
  containerWidth: number,
): number {
  return clampMonitorListWidth(
    preferredWidth ?? defaultMonitorListWidth(containerWidth),
    containerWidth,
  );
}

export function monitorListWidthFromPointer(
  startWidth: number,
  deltaX: number,
  containerWidth: number,
): number {
  return clampMonitorListWidth(startWidth + deltaX, containerWidth);
}

export function monitorListWidthPercent(width: number, containerWidth: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(containerWidth) || containerWidth <= 0) {
    return 0;
  }
  return Math.round((width / containerWidth) * 100);
}
