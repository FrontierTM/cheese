import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/renderer/lib/ui/cn";
import { CARD_SURFACE } from "./Card";
import { IconTile } from "./IconTile";

export interface PageHeaderProps {
  /** Accessible name for the overview section. */
  sectionLabel: string;
  icon: LucideIcon;
  title: string;
  badge?: ReactNode;
  meta?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}

/** Overview header card shared by the Monitor page views (Stats, Filters, Codecs, Settings). */
export function PageHeader({
  sectionLabel,
  icon,
  title,
  badge,
  meta,
  description,
  actions,
}: PageHeaderProps) {
  return (
    <section aria-label={sectionLabel} className={cn(CARD_SURFACE, "px-4 py-4 sm:px-5")}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-[300px] items-center gap-3.5">
          <IconTile icon={icon} tone="accent" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h2 className="text-[18px] font-semibold leading-tight tracking-[-0.02em] text-cream">
                {title}
              </h2>
              {badge}
              {meta ? (
                <span className="font-mono text-[11px] tabular-nums text-cream-faint">{meta}</span>
              ) : null}
            </div>
            {description ? (
              <p className="mt-1 text-[12px] leading-snug text-cream-dim">{description}</p>
            ) : null}
          </div>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </section>
  );
}
