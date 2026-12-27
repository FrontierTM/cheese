import {
  hasBlockingDiagnostics,
  type ParsedSearchQuery,
  parseSearchQuery,
  primaryDiagnostic,
  removeQueryRange,
} from "@shared/search";
import { BookmarkPlus, CircleAlert, TriangleAlert, X } from "lucide-react";
import { useMemo } from "react";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";

/**
 * Second toolbar line: removable qualifier chips, parse diagnostics, content
 * search status, and "Save as filter".
 */
export function MonitorSearchMetaRow() {
  const query = useAppStore((state) => state.monitorFilters.query);
  const setMonitorFilters = useAppStore((state) => state.setMonitorFilters);
  const seedFilterDraft = useAppStore((state) => state.seedFilterDraft);
  const appliedSearchQuery = useAppStore((state) => state.appliedSearchQuery);
  const contentSearch = useAppStore((state) => state.contentSearch);

  const parsed: ParsedSearchQuery = useMemo(() => parseSearchQuery(query), [query]);
  const blocking = useMemo(() => hasBlockingDiagnostics(parsed), [parsed]);
  const diagnostic = query.trim() ? primaryDiagnostic(parsed) : undefined;
  const appliedParsed = useMemo(
    () => (appliedSearchQuery === query ? parsed : parseSearchQuery(appliedSearchQuery)),
    [appliedSearchQuery, query, parsed],
  );

  if (!query.trim()) return null;

  const chips = blocking ? [] : parsed.chips;
  const showSave = !blocking && parsed.active;
  const searching =
    !blocking &&
    appliedParsed.requiresContent &&
    contentSearch.status === "searching" &&
    contentSearch.query === appliedSearchQuery.trim();
  const searchError =
    !blocking &&
    appliedParsed.requiresContent &&
    contentSearch.status === "error" &&
    contentSearch.query === appliedSearchQuery.trim()
      ? (contentSearch.error?.message ?? "Content search failed.")
      : null;

  const removeChip = (start: number, end: number) => {
    const next = removeQueryRange(query, start, end);
    setMonitorFilters({ query: next });
    requestAnimationFrame(() => document.getElementById("packet-search")?.focus());
  };

  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {chips.map((chip) => (
          <span
            key={`${chip.start}-${chip.end}`}
            title={chip.label}
            className={cn(
              "inline-flex h-6 max-w-[250px] items-center gap-1 rounded border pl-2 pr-1 font-mono text-micro",
              chip.filter
                ? "border-cheese/50 bg-cheese/[0.08] text-cheese-soft"
                : "border-line bg-ink text-cream-dim",
            )}
          >
            <span className="min-w-0 truncate">{chip.label}</span>
            <button
              type="button"
              aria-label={`Remove ${chip.label}`}
              onClick={() => removeChip(chip.start, chip.end)}
              className="inline-flex size-4 shrink-0 items-center justify-center rounded text-cream-faint transition-colors hover:bg-white/[0.08] hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </span>
        ))}
        {diagnostic ? (
          <span
            role={diagnostic.kind === "error" ? "alert" : "status"}
            className={cn(
              "inline-flex min-w-0 items-center gap-1.5 text-caption leading-snug",
              diagnostic.kind === "error" ? "text-rose-300" : "text-amber-200/90",
            )}
          >
            {diagnostic.kind === "error" ? (
              <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
            )}
            <span className="min-w-0 break-words">{diagnostic.message}</span>
          </span>
        ) : null}
        {chips.length === 0 && !diagnostic && searching ? (
          <span className="inline-flex items-center gap-1.5 text-caption text-cream-faint">
            <Spinner className="size-3.5 text-cheese-soft" />
            Searching payloads…
          </span>
        ) : null}
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {searching && (chips.length > 0 || diagnostic) ? (
          <span className="inline-flex items-center gap-1.5 text-caption text-cream-faint">
            <Spinner className="size-3.5 text-cheese-soft" />
            Searching payloads…
          </span>
        ) : null}
        {searchError ? (
          <span
            role="alert"
            className="inline-flex items-center gap-1.5 text-caption text-rose-300"
          >
            <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
            {searchError}
          </span>
        ) : null}
        {query ? (
          <button
            type="button"
            onClick={() => {
              setMonitorFilters({ query: "" });
              requestAnimationFrame(() => document.getElementById("packet-search")?.focus());
            }}
            className="inline-flex h-7 items-center rounded-md px-2 text-caption font-medium text-cream-faint outline-none transition-colors hover:bg-white/[0.05] hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50"
          >
            Clear all
          </button>
        ) : null}
        <button
          type="button"
          disabled={!showSave}
          title={
            showSave
              ? "Open the Filters page with this query prefilled"
              : "Fix the query before saving it as a filter"
          }
          onClick={() => {
            if (!showSave) return;
            seedFilterDraft(query);
          }}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-surface-2 px-2 text-caption font-medium text-cream-dim outline-none transition-colors hover:border-line-strong hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50 disabled:pointer-events-none disabled:opacity-40"
        >
          <BookmarkPlus className="size-3.5" aria-hidden="true" />
          Save as filter
        </button>
      </div>
    </div>
  );
}
