import type { LucideIcon } from "lucide-react";
import { cn } from "@/renderer/lib/ui/cn";

export type IconTone = "accent" | "neutral" | "mint" | "coral" | "sky" | "amber";

const TONES: Record<IconTone, string> = {
  accent: "border-cheese/25 bg-cheese/[0.12] text-cheese-soft",
  neutral: "border-line bg-surface-2 text-cream-dim",
  mint: "border-mint/25 bg-mint/[0.1] text-mint",
  coral: "border-coral/25 bg-coral/[0.1] text-coral",
  sky: "border-sky-400/25 bg-sky-400/[0.1] text-sky-300",
  amber: "border-amber-400/25 bg-amber-400/[0.1] text-amber-300",
};

const SIZES = {
  sm: "size-7 rounded-lg [&_svg]:size-3.5",
  md: "size-9 rounded-xl [&_svg]:size-[18px]",
  lg: "size-11 rounded-xl [&_svg]:size-5",
} as const;

export interface IconTileProps {
  icon: LucideIcon;
  tone?: IconTone;
  size?: keyof typeof SIZES;
  className?: string;
}

/** Tinted square icon container shared by cards, page headers, and empty states. */
export function IconTile({ icon: Icon, tone = "neutral", size = "md", className }: IconTileProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center border shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]",
        SIZES[size],
        TONES[tone],
        className,
      )}
    >
      <Icon />
    </span>
  );
}
