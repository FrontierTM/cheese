import type { ComponentPropsWithRef } from "react";
import { cn } from "@/renderer/lib/ui/cn";

export interface LabelProps extends ComponentPropsWithRef<"label"> {
  /** Shows the small uppercase "Optional" tag after the label text. */
  optional?: boolean;
  className?: string;
}

/** Standard form label with optional-tag support. */
export function Label({ optional = false, className, children, ...rest }: LabelProps) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: association comes from htmlFor at the call site or from wrapping a control
    <label
      {...rest}
      className={cn(
        "flex items-center gap-1.5 text-[12px] font-medium leading-none text-cream-dim",
        className,
      )}
    >
      {children}
      {optional ? (
        <span className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-[0.12em] text-cream-faint">
          Optional
        </span>
      ) : null}
    </label>
  );
}
