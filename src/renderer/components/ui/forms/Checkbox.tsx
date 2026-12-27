import { Check } from "lucide-react";
import type { ComponentPropsWithRef } from "react";
import { cn } from "@/renderer/lib/ui/cn";

export interface CheckboxProps extends Omit<ComponentPropsWithRef<"input">, "type" | "className"> {
  /** Extra classes on the visual checkbox square. */
  indicatorClassName?: string;
  /** Apply the focus ring to the indicator (turn off when a wrapping label/card owns it). */
  showFocusRing?: boolean;
}

/**
 * Custom checkbox control: a visually hidden native checkbox keeps form and
 * keyboard semantics while the sibling square provides the styled check.
 * Render it inside a `<label>` (or `Label`) for a clickable target and name.
 */
export function Checkbox({
  ref,
  checked,
  indicatorClassName,
  showFocusRing = true,
  ...rest
}: CheckboxProps) {
  return (
    <>
      <input {...rest} ref={ref} type="checkbox" checked={checked} className="peer sr-only" />
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-[border-color,background-color,box-shadow] duration-150",
          showFocusRing &&
            "peer-focus-visible:ring-2 peer-focus-visible:ring-cheese/50 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface",
          checked ? "border-cheese bg-cheese text-[#1c0f03]" : "border-line-strong bg-ink/50",
          indicatorClassName,
        )}
      >
        <Check
          className={cn(
            "size-3 transition-[opacity,transform] duration-150",
            checked ? "scale-100 opacity-100" : "scale-75 opacity-0",
          )}
          strokeWidth={3}
        />
      </span>
    </>
  );
}
