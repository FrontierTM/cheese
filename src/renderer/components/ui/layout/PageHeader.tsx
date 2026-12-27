import type { ReactNode } from "react";

export interface PageHeaderProps {
  /** Accessible name for the overview section. */
  sectionLabel: string;
  title: string;
  badge?: ReactNode;
  meta?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}

/** Page heading used by the Monitor sub-views (Stats, Entities, Filters, Codecs, Settings). */
export function PageHeader({
  sectionLabel,
  title,
  badge,
  meta,
  description,
  actions,
}: PageHeaderProps) {
  return (
    <section
      aria-label={sectionLabel}
      className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 border-b border-line pb-4"
    >
      <div className="min-w-0 flex-1 basis-[300px]">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h2 className="text-page font-semibold text-cream">{title}</h2>
          {badge}
        </div>
        {description ? (
          <p className="mt-1 max-w-[720px] font-minecraft text-body leading-snug text-cream-dim">
            {description}
          </p>
        ) : null}
        {meta ? <div className="mt-1.5 font-mono text-caption text-cream-faint">{meta}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </section>
  );
}
