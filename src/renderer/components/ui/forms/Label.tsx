import type { ComponentPropsWithRef } from "react";
import { cn } from "@/renderer/lib/ui/cn";

export interface LabelProps extends ComponentPropsWithRef<"label"> {
  /** Shows a muted "(optional)" suffix after the label text. */
  optional?: boolean;
  className?: string;
}

/** Standard form label with optional-field support. */
export function Label({ optional = false, className, children, ...rest }: LabelProps) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: association comes from htmlFor at the call site or from wrapping a control
    <label
      {...rest}
      className={cn(
        "flex items-center gap-1.5 text-label font-medium leading-none text-cream-dim",
        className,
      )}
    >
      {children}
      {optional ? (
        <span className="text-caption font-normal text-cream-faint">(optional)</span>
      ) : null}
    </label>
  );
}
