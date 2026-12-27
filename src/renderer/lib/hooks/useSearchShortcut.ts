import type { RefObject } from "react";
import { useEventListener } from "usehooks-ts";

const FIELD_SELECTOR =
  "input, textarea, select, [data-select-trigger], [data-select-menu], [contenteditable='true']";

/** Focus and select a search input when "/" is pressed outside fields or dialogs. */
export function useSearchShortcut(inputRef: RefObject<HTMLInputElement | null>): void {
  useEventListener("keydown", (event) => {
    if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target instanceof Element && event.target.closest(FIELD_SELECTOR)) return;
    if (document.querySelector('[role="dialog"]')) return;
    event.preventDefault();
    inputRef.current?.focus();
    inputRef.current?.select();
  });
}
