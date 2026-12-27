import { BookmarkPlus, Copy, History, Play, Plus, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Modal } from "@/renderer/components/ui/overlays/Modal";
import { ModalHeader } from "@/renderer/components/ui/overlays/ModalHeader";
import { InlineCode } from "@/renderer/components/ui/viewers/code/CodeBlock";
import { SECTION_TITLE, STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import {
  FILTER_TEMPLATES,
  type FilterTemplate,
  filterColorMeta,
  QUERY_SNIPPETS,
} from "@/renderer/lib/filters/filtersUi";
import { cn } from "@/renderer/lib/ui/cn";
import { CARD_HEADER } from "./FiltersControls";

export function TemplatesSection({
  onUseTemplate,
}: {
  onUseTemplate: (template: FilterTemplate) => void;
}) {
  return (
    <section aria-label="Filter templates" className="flex min-w-0 flex-col gap-2">
      <div>
        <h3 className={SECTION_TITLE}>Templates</h3>
        <p className="mt-1 font-minecraft text-label leading-snug text-cream-faint">
          Start from a ready-made filter, then adjust its name, query, and actions before saving.
        </p>
      </div>

      <div className="grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2 xl:grid-cols-4">
        {FILTER_TEMPLATES.map((template) => {
          const color = filterColorMeta(template.color);
          return (
            <article key={template.key} className="flex min-w-0 flex-col bg-surface p-4">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn("size-2 shrink-0 rounded-full", color.dot)}
                />
                <h4
                  className="min-w-0 truncate text-label font-medium text-cream"
                  title={template.name}
                >
                  {template.name}
                </h4>
              </div>
              <p
                className="mt-1.5 line-clamp-2 text-caption leading-relaxed text-cream-faint"
                title={template.description}
              >
                {template.description}
              </p>
              <div
                className="mt-2.5 line-clamp-3 break-words whitespace-pre-wrap rounded border border-line bg-ink px-2 py-1.5 font-mono text-micro leading-relaxed text-cream-dim"
                title={template.query}
              >
                <InlineCode code={template.query} language="query" />
              </div>
              <div className="mt-auto pt-3">
                <Button
                  variant="outline"
                  size="xs"
                  icon={<Plus className="size-3.5" aria-hidden="true" />}
                  onClick={() => onUseTemplate(template)}
                  aria-label={`Use template ${template.name}`}
                  title={`Open “${template.name}” as a new filter draft`}
                >
                  Use template
                </Button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

export function RecentSearchesCard({
  recents,
  onApply,
  onSaveAsFilter,
  onClear,
}: {
  recents: readonly string[];
  onApply: (query: string) => void;
  onSaveAsFilter: (query: string) => void;
  onClear: () => void;
}) {
  const items = recents.slice(0, 8);

  return (
    <section aria-label="Recent searches" className={cn(STATS_CARD, "flex min-w-0 flex-col")}>
      <div className={CARD_HEADER}>
        <div className="min-w-0">
          <h3 className={SECTION_TITLE}>Recent searches</h3>
          <p className="mt-1 font-minecraft text-label leading-snug text-cream-faint">
            Searches you ran in Monitor · apply one as-is or save it as a filter.
          </p>
        </div>
        <Button
          variant="ghost"
          size="xs"
          icon={<Trash2 className="size-3.5" aria-hidden="true" />}
          onClick={onClear}
          disabled={items.length === 0}
          title={items.length === 0 ? "No recent searches to clear" : "Clear recent searches"}
        >
          Clear history
        </Button>
      </div>

      {items.length === 0 ? (
        <p className="px-4 py-5 text-center font-minecraft text-label text-cream-faint">
          Run searches in Monitor and press Enter to keep them here.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((query) => (
            <li key={query} className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 px-4 py-2.5">
              <History className="size-3.5 shrink-0 text-cream-faint" aria-hidden="true" />
              <span
                className="min-w-0 flex-1 basis-[180px] truncate font-mono text-caption text-cream-dim"
                title={query}
              >
                <InlineCode code={query} language="query" />
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  variant="outline"
                  size="xs"
                  icon={<Play className="size-3" aria-hidden="true" />}
                  onClick={() => onApply(query)}
                  aria-label={`Apply recent search ${query} in Monitor`}
                  title="Open this search in Monitor"
                >
                  Apply
                </Button>
                <Button
                  variant="outline"
                  size="xs"
                  icon={<BookmarkPlus className="size-3.5" aria-hidden="true" />}
                  onClick={() => onSaveAsFilter(query)}
                  aria-label={`Save recent search ${query} as a filter`}
                  title="Open this search as a new filter draft"
                >
                  Save as filter
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CodeTag({ children }: { children: ReactNode }) {
  return (
    <code className="rounded border border-line bg-surface-2 px-1 py-px font-mono text-caption text-cream-dim">
      {children}
    </code>
  );
}

export function QueryReferenceModal({
  onClose,
  onTry,
  onCopyQuery,
}: {
  onClose: () => void;
  onTry: (query: string) => void;
  onCopyQuery: (query: string) => void;
}) {
  return (
    <Modal
      open
      onClose={onClose}
      labelledBy="query-reference-title"
      describedBy="query-reference-description"
      className="max-w-[840px]"
    >
      <ModalHeader
        title="Query reference"
        titleId="query-reference-title"
        description="Click a query to copy it, or run it in Monitor with Try."
        descriptionId="query-reference-description"
        closeLabel="Close query reference"
        onClose={onClose}
      />

      <div className="flex max-h-[min(70vh,640px)] flex-col gap-4 overflow-y-auto px-5 pb-5 sm:px-6 sm:pb-6">
        <p className="font-minecraft text-body leading-relaxed text-cream-dim">
          Space-separated terms are ANDed; combine them with <CodeTag>AND</CodeTag>,{" "}
          <CodeTag>OR</CodeTag>, and <CodeTag>NOT</CodeTag> (or a leading <CodeTag>-</CodeTag>), and
          group with parentheses. Quote text with <CodeTag>&quot;…&quot;</CodeTag> or use{" "}
          <CodeTag>/regex/</CodeTag> (case-insensitive by default; add <CodeTag>c</CodeTag> for
          case-sensitive). Sizes accept <CodeTag>b</CodeTag>, <CodeTag>kb</CodeTag>, and{" "}
          <CodeTag>mb</CodeTag> units. Content views are Strings, JSON, and Hex — search them with{" "}
          <CodeTag>strings:</CodeTag>, <CodeTag>json:</CodeTag>, and <CodeTag>hex:</CodeTag>.
        </p>

        <div className="divide-y divide-line overflow-hidden rounded-md border border-line">
          {QUERY_SNIPPETS.map((snippet) => (
            <div key={snippet.title} className="flex min-w-0 flex-col gap-1.5 px-3 py-3">
              <div className="flex items-start justify-between gap-2">
                <h4 className="min-w-0 text-label font-medium leading-snug text-cream">
                  {snippet.title}
                </h4>
                <Button
                  variant="outline"
                  size="xs"
                  icon={<Play className="size-3" aria-hidden="true" />}
                  onClick={() => onTry(snippet.query)}
                  aria-label={`Try ${snippet.query} in Monitor`}
                  title="Run this query in Monitor"
                >
                  Try
                </Button>
              </div>

              <button
                type="button"
                onClick={() => onCopyQuery(snippet.query)}
                title="Copy query"
                aria-label={`Copy query ${snippet.query}`}
                className="group flex w-full min-w-0 items-start justify-between gap-2 rounded border border-line bg-ink px-2 py-1.5 text-left font-mono text-caption leading-relaxed text-cheese-soft outline-none transition-colors hover:border-cheese focus-visible:ring-2 focus-visible:ring-cheese/50"
              >
                <InlineCode
                  code={snippet.query}
                  language="query"
                  className="min-w-0 whitespace-pre-wrap break-words"
                />
                <Copy
                  className="mt-0.5 size-3 shrink-0 text-cream-faint transition-colors group-hover:text-cheese-soft"
                  aria-hidden="true"
                />
              </button>

              <p className="font-minecraft text-label leading-snug text-cream-faint">
                {snippet.description}
              </p>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
