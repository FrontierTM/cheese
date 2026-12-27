import type { ButtonHTMLAttributes, MouseEvent as ReactMouseEvent, Ref } from "react";
import { cn } from "@/renderer/lib/ui/cn";

export interface SwitchProps
  extends Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    "aria-checked" | "aria-label" | "children" | "className" | "onChange" | "role" | "type"
  > {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Accessible name; also the default tooltip. */
  label: string;
  title?: string;
  className?: string;
  ref?: Ref<HTMLButtonElement>;
}

/** Custom pill toggle with `role="switch"` and Space/Enter support. */
export function Switch({
  checked,
  onChange,
  label,
  title,
  className,
  ref,
  disabled = false,
  onClick,
  ...rest
}: SwitchProps) {
  const handleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    onClick?.(event);
    if (event.defaultPrevented) return;
    onChange(!checked);
  };

  return (
    <button
      {...rest}
      ref={ref}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={title ?? label}
      disabled={disabled}
      onClick={handleClick}
      className={cn(
        "group relative inline-flex shrink-0 items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-cheese/50 focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-40",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative inline-flex h-5 w-9 items-center rounded-full border transition-colors duration-150",
          checked
            ? "border-cheese/80 bg-cheese shadow-[0_0_16px_-6px_rgba(255,138,31,0.8)]"
            : "border-line-strong bg-surface-4",
          !disabled && !checked && "group-hover:border-[#3d4a59]",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "inline-block size-3.5 rounded-full shadow-[0_1px_3px_rgba(0,0,0,0.45)] transition-[transform,background-color] duration-150",
            checked ? "translate-x-[19px] bg-[#1b0e03]" : "translate-x-[2px] bg-cream-dim",
          )}
        />
      </span>
    </button>
  );
}
