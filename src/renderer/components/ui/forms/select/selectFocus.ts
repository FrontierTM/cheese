import { tabbable } from "tabbable";

/** Move focus to the next/previous tabbable control in the surrounding dialog. */
export function focusAdjacent(trigger: HTMLElement | null, backwards: boolean): void {
  if (!trigger) return;
  const container = trigger.closest('[role="dialog"]') ?? document.body;
  const candidates = tabbable(container).filter(
    (element): element is HTMLElement =>
      element instanceof HTMLElement && element.getAttribute("aria-hidden") !== "true",
  );
  const index = candidates.indexOf(trigger);
  if (index < 0) {
    trigger.focus({ preventScroll: true });
    return;
  }
  const next = candidates[index + (backwards ? -1 : 1)];
  (next ?? trigger).focus({ preventScroll: true });
}
