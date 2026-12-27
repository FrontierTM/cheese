import { Loader2 } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/renderer/lib/ui/cn";

export type ButtonVariant = "primary" | "outline" | "ghost" | "rose" | "roseSolid";

export type ButtonSize = "xs" | "sm" | "md";

const BASE =
  "inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-cheese/60 focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:pointer-events-none disabled:opacity-40";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-cheese text-on-accent hover:bg-cheese-bright active:bg-cheese",
  outline:
    "border border-line-strong bg-surface-2 text-cream hover:border-line-strong hover:bg-surface-3",
  ghost: "text-cream-dim hover:bg-white/[0.06] hover:text-cream",
  rose: "border border-rose-400/30 text-rose-300 hover:border-rose-400 hover:bg-rose-500/10 hover:text-rose-200",
  roseSolid: "bg-rose-500 text-white hover:bg-rose-400",
};

const SIZES: Record<ButtonSize, string> = {
  xs: "h-7 px-2.5 text-caption",
  sm: "h-8 px-3 text-label",
  md: "h-10 px-4 text-body",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  icon,
  className,
  children,
  disabled,
  type = "button",
  ref,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      className={cn(BASE, VARIANTS[variant], SIZES[size], className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : icon}
      {children}
    </button>
  );
}

export interface LinkButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> {
  icon?: ReactNode;
  className?: string;
  ref?: Ref<HTMLButtonElement>;
}

/** Inline text action styled as an accent link (for external-report / docs actions). */
export function LinkButton({
  icon,
  className,
  children,
  type = "button",
  ref,
  ...rest
}: LinkButtonProps) {
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      className={cn(
        "inline-flex items-center gap-1.5 self-start rounded-md text-label font-medium text-cheese-soft underline-offset-4 outline-none transition-colors hover:text-cheese-bright hover:underline focus-visible:ring-2 focus-visible:ring-cheese/50 sm:self-auto",
        className,
      )}
    >
      {icon}
      {children}
    </button>
  );
}
