import { isRecord } from "@shared/validation/guards";

/**
 * Bounds of the custom Windows maximize button in renderer CSS pixels.
 * `right` is the inset from the viewport's right edge so the native hit target
 * follows horizontal window resizing without waiting for a renderer round-trip.
 */
export interface TitleBarMaxOverlayRect {
  top: number;
  right: number;
  width: number;
  height: number;
}

const MAX_CSS_COORDINATE = 100_000;
const MAX_CSS_SIZE = 10_000;

function finiteInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

/**
 * Returns `null` to hide the overlay, a sanitized rect to show it, or
 * `undefined` when the payload is malformed.
 */
export function sanitizeTitleBarMaxOverlayRect(
  value: unknown,
): TitleBarMaxOverlayRect | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  if (
    !finiteInRange(value.top, 0, MAX_CSS_COORDINATE) ||
    !finiteInRange(value.right, 0, MAX_CSS_COORDINATE) ||
    !finiteInRange(value.width, 0.01, MAX_CSS_SIZE) ||
    !finiteInRange(value.height, 0.01, MAX_CSS_SIZE)
  ) {
    return undefined;
  }
  return {
    top: value.top,
    right: value.right,
    width: value.width,
    height: value.height,
  };
}
