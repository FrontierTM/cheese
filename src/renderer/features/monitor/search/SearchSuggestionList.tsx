import { Clock, ListFilter, Search } from "lucide-react";
import type { RefObject } from "react";
import type { SearchSuggestion } from "@/renderer/lib/search/searchUi";
import { cn } from "@/renderer/lib/ui/cn";
import { groupSearchSuggestions } from "./monitorSearchModel";

const SECTION_LABEL: Record<SearchSuggestion["section"], string> = {
  recents: "Recent searches",
  filters: "Filters",
  values: "Values",
};

const SECTION_ICON: Record<SearchSuggestion["section"], typeof Search> = {
  recents: Clock,
  filters: ListFilter,
  values: Search,
};

export interface SearchSuggestionListProps {
  suggestions: readonly SearchSuggestion[];
  active: number;
  listRef: RefObject<HTMLDivElement | null>;
  onActiveChange: (index: number) => void;
  onAccept: (suggestion: SearchSuggestion) => void;
}

export function SearchSuggestionList({
  suggestions,
  active,
  listRef,
  onActiveChange,
  onAccept,
}: SearchSuggestionListProps) {
  const grouped = groupSearchSuggestions(suggestions);

  return (
    <div
      ref={listRef}
      id="packet-search-suggestions"
      role="listbox"
      aria-label="Search suggestions"
      className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 max-h-[320px] overflow-y-auto rounded-lg border border-line-strong bg-surface-3 py-1 shadow-pop"
    >
      {grouped.map((group) => {
        const SectionIcon = SECTION_ICON[group.section];
        return (
          <div key={group.section}>
            <div
              role="presentation"
              className="flex items-center gap-1.5 px-2.5 pb-1 pt-1.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.16em] text-cream-faint"
            >
              <SectionIcon className="size-3" aria-hidden="true" />
              {SECTION_LABEL[group.section]}
            </div>
            {group.items.map(({ suggestion, index }) => {
              const selected = index === active;
              return (
                <div
                  key={suggestion.id}
                  id={`packet-search-option-${index}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={selected}
                  data-suggestion-index={index}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => onActiveChange(index)}
                  onClick={() => onAccept(suggestion)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onAccept(suggestion);
                    }
                  }}
                  className={cn(
                    "flex cursor-pointer items-baseline gap-2 px-2.5 py-1.5 text-left transition-colors",
                    selected ? "bg-white/[0.07]" : "hover:bg-white/[0.04]",
                  )}
                >
                  <span
                    className={cn(
                      "shrink-0 truncate font-mono text-[12px]",
                      suggestion.section === "filters"
                        ? "text-cheese-soft"
                        : suggestion.section === "values"
                          ? "text-sky-300"
                          : "text-cream",
                    )}
                  >
                    {suggestion.label}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[11px] text-cream-faint">
                    {suggestion.description}
                  </span>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
