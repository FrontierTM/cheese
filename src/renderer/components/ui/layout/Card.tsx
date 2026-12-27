import type { LucideIcon } from "lucide-react";
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/renderer/lib/ui/cn";
import { IconTile, type IconTone } from "./IconTile";

/** Shared surface for cards, panels, and page sections. */
export const CARD_SURFACE = "min-w-0 rounded-xl border border-line bg-surface shadow-card";

/** Shared header row for cards that contain lists, tables, or forms. */
export const CARD_HEADER_CLASS =
  "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line/70 px-4 py-3.5";

/** Card or section title. */
export const CARD_TITLE_CLASS = "text-[14px] font-semibold tracking-[-0.01em] text-cream";

/** Card with the standard panel surface. */
export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn(CARD_SURFACE, className)} {...rest} />;
}

export interface CardHeaderProps {
  icon: LucideIcon;
  tone?: IconTone;
  title: ReactNode;
  description?: ReactNode;
  trailing?: ReactNode;
  className?: string;
}

/** Icon, title, description, and optional trailing content for a card header. */
export function CardHeader({
  icon,
  tone = "neutral",
  title,
  description,
  trailing,
  className,
}: CardHeaderProps) {
  return (
    <header
      className={cn("flex items-start gap-3.5 px-5 pb-4 pt-5 sm:px-6 sm:pb-5 sm:pt-6", className)}
    >
      <IconTile icon={icon} tone={tone} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[17px] font-semibold leading-tight tracking-[-0.015em] text-cream">
            {title}
          </h2>
          {trailing}
        </div>
        {description ? (
          <p className="mt-1 text-[12.5px] leading-relaxed text-cream-dim">{description}</p>
        ) : null}
      </div>
    </header>
  );
}

export interface PanelHeaderProps {
  icon: LucideIcon;
  tone?: IconTone;
  title: ReactNode;
  badge?: ReactNode;
  description?: ReactNode;
  trailing?: ReactNode;
}

/** Header row for list, table, and settings cards: icon tile, title, badge, description, actions. */
export function PanelHeader({
  icon,
  tone = "neutral",
  title,
  badge,
  description,
  trailing,
}: PanelHeaderProps) {
  return (
    <div className={CARD_HEADER_CLASS}>
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <IconTile icon={icon} tone={tone} className="mt-0.5" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className={CARD_TITLE_CLASS}>{title}</h3>
            {badge}
          </div>
          {description ? (
            <p className="mt-1 max-w-[820px] text-[11.5px] leading-snug text-cream-faint">
              {description}
            </p>
          ) : null}
        </div>
      </div>
      {trailing ? <div className="flex shrink-0 items-center gap-2">{trailing}</div> : null}
    </div>
  );
}
