import { type RefObject, useRef } from "react";
import { useResizeObserver } from "usehooks-ts";

/**
 * Track an element's rendered CSS-pixel width. When disabled, the reported
 * width resets to 0 so callers can ignore measurements while hidden.
 */
export function useElementWidth<T extends HTMLElement>(
  ref: RefObject<T | null>,
  enabled = true,
): number {
  const size = useResizeObserver({
    ref: ref as RefObject<T>,
    box: "border-box",
  });
  return enabled ? Math.round(size.width ?? 0) : 0;
}

/** Convenience variant that owns the element ref and returns `[ref, width]`. */
export function useElementWidthRef<T extends HTMLElement>(
  enabled = true,
): readonly [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const width = useElementWidth(ref, enabled);
  return [ref, width] as const;
}
