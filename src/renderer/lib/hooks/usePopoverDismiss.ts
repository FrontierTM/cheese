import type { RefObject } from "react";
import { useEventListener } from "usehooks-ts";

interface PopoverDismissOptions {
  open: boolean;
  containerRef: RefObject<HTMLElement | null>;
  onDismiss: () => void;
}

/** Dismiss a popover on outside pointerdown or Escape, restoring trigger focus on Escape. */
export function usePopoverDismiss({ open, containerRef, onDismiss }: PopoverDismissOptions): void {
  useEventListener(
    "pointerdown",
    (event) => {
      if (!open) return;
      const target = event.target;
      if (!(target instanceof Node) || !target.isConnected) return;
      if (containerRef.current && !containerRef.current.contains(target)) onDismiss();
    },
    undefined,
    { capture: true },
  );

  useEventListener("keydown", (event) => {
    if (!open || event.key !== "Escape") return;
    if (containerRef.current?.contains(document.activeElement)) {
      containerRef.current.querySelector<HTMLButtonElement>("button[aria-haspopup]")?.focus();
    }
    onDismiss();
  });
}
