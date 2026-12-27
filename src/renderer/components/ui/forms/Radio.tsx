import type { ComponentPropsWithRef } from "react";
import { cn } from "@/renderer/lib/ui/cn";

export interface RadioProps extends Omit<ComponentPropsWithRef<"input">, "type" | "className"> {
  /** Extra classes on the visual indicator circle. */
  indicatorClassName?: string;
  /** Apply the focus ring to the indicator (turn off when a wrapping label/card owns it). */
  showFocusRing?: boolean;
}

/**
 * Custom radio control: a visually hidden native radio keeps form/keyboard
 * semantics while the sibling indicator provides the styled dot. Render it
 * inside a `<label>` (or `Label`) for a clickable target and accessible name.
 */
export function Radio({
  ref,
  checked,
  indicatorClassName,
  showFocusRing = true,
  ...rest
}: RadioProps) {
  return (
    <>
      <input {...rest} ref={ref} type="radio" checked={checked} className="peer sr-only" />
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex size-3.5 shrink-0 items-center justify-center rounded-full border transition-[border-color,background-color,box-shadow] duration-150",
          showFocusRing &&
            "peer-focus-visible:ring-2 peer-focus-visible:ring-cheese/50 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface",
          checked ? "border-cheese/50 bg-cheese" : "border-line-strong bg-surface-2",
          indicatorClassName,
        )}
      >
        <span
          className={cn(
            "size-1.5 rounded-full bg-on-accent transition-transform duration-150",
            checked ? "scale-100" : "scale-0",
          )}
        />
      </span>
    </>
  );
}
