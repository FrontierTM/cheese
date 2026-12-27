import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/renderer/lib/ui/cn";

/** Shared surface for cards, panels, and page sections. */
export const CARD_SURFACE = "min-w-0 rounded-lg border border-line bg-surface";

/** Shared header row for cards that contain lists, tables, or forms. */
export const CARD_HEADER_CLASS =
  "flex flex-wrap items-start justify-between gap-x-3 gap-y-2 border-b border-line px-4 py-3";

/** Card or section title. */
export const CARD_TITLE_CLASS = "text-title font-semibold text-cream";

/** Card with the standard panel surface. */
export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn(CARD_SURFACE, className)} {...rest} />;
}

export interface CardHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  trailing?: ReactNode;
  className?: string;
}

/** Title, description, and optional trailing content for a card header. */
export function CardHeader({ title, description, trailing, className }: CardHeaderProps) {
  return (
    <header className={cn("flex items-start justify-between gap-3 px-4 pb-3 pt-4", className)}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-title font-semibold text-cream">{title}</h2>
          {trailing}
        </div>
        {description ? (
          <p className="mt-1 font-minecraft text-body leading-snug text-cream-dim">{description}</p>
        ) : null}
      </div>
    </header>
  );
}

export interface PanelHeaderProps {
  title: ReactNode;
  badge?: ReactNode;
  description?: ReactNode;
  trailing?: ReactNode;
}

/** Header row for list, table, and settings cards: title, badge, description, actions. */
export function PanelHeader({ title, badge, description, trailing }: PanelHeaderProps) {
  return (
    <div className={CARD_HEADER_CLASS}>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className={CARD_TITLE_CLASS}>{title}</h3>
          {badge}
        </div>
        {description ? (
          <p className="mt-1 max-w-[820px] font-minecraft text-body leading-snug text-cream-faint">
            {description}
          </p>
        ) : null}
      </div>
      {trailing ? <div className="flex shrink-0 items-center gap-2">{trailing}</div> : null}
    </div>
  );
}
