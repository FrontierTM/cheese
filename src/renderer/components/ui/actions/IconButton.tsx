import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/renderer/lib/ui/cn";

export type IconButtonSize = "xs" | "sm" | "md";
export type IconButtonTone = "default" | "danger";

export interface IconButtonProps
  extends Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    "aria-label" | "children" | "className" | "type"
  > {
  /** Accessible name; also the default tooltip. */
  label: string;
  icon: ReactNode;
  tone?: IconButtonTone;
  size?: IconButtonSize;
  className?: string;
  ref?: Ref<HTMLButtonElement>;
}

const BASE =
  "inline-flex shrink-0 items-center justify-center rounded-lg outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cheese/50 disabled:pointer-events-none disabled:opacity-40";

const SIZES: Record<IconButtonSize, string> = {
  xs: "size-5 rounded-md",
  sm: "size-7",
  md: "size-8",
};

const TONES: Record<IconButtonTone, string> = {
  default: "text-cream-faint hover:bg-white/[0.07] hover:text-cream",
  danger: "text-cream-faint hover:bg-rose-500/10 hover:text-rose-300",
};

/** Square ghost button for icon-only actions. */
export function IconButton({
  label,
  icon,
  tone = "default",
  size = "sm",
  className,
  ref,
  title,
  disabled,
  ...rest
}: IconButtonProps) {
  return (
    <button
      {...rest}
      ref={ref}
      type="button"
      disabled={disabled}
      aria-label={label}
      title={title ?? label}
      className={cn(BASE, SIZES[size], TONES[tone], className)}
    >
      {icon}
    </button>
  );
}
