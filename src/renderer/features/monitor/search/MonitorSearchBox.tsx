import { hasBlockingDiagnostics, parseSearchQuery, type QueryHighlightKind } from "@shared/search";
import { Search, X } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { Input } from "@/renderer/components/ui/forms/Input";
import { useSearchShortcut } from "@/renderer/lib/hooks/useSearchShortcut";
import {
  applySuggestion,
  buildSearchHighlightSpans,
  buildSearchSuggestions,
  type SearchSuggestion,
  type SuggestionInput,
} from "@/renderer/lib/search/searchUi";
import { useAppStore } from "@/renderer/store/appStore";
import { captureFacets, moveSuggestionIndex } from "./monitorSearchModel";
import { SearchSuggestionList } from "./SearchSuggestionList";

const HIGHLIGHT_CLASS: Record<QueryHighlightKind | "plain", string> = {
  plain: "text-cream",
  filter: "text-cheese-soft",
  value: "text-sky-300",
  string: "text-emerald-300",
  regex: "text-lime-300",
  hex: "text-amber-300",
  operator: "text-rose-300 font-semibold",
  negation: "text-rose-300 font-semibold",
  paren: "text-cream-dim",
  text: "text-cream",
  error: "text-rose-300 underline decoration-rose-400/70 decoration-wavy underline-offset-2",
};

const PLACEHOLDER =
  'Search packets...  try packet:map_chunk, json:health, strings:"Welcome", size:>16kb';

/**
 * GitHub-style search input: syntax-colored overlay, context-aware
 * autocomplete/recents combobox, "/" shortcut, and Escape handling.
 */
export function MonitorSearchBox() {
  const query = useAppStore((state) => state.monitorFilters.query);
  const setMonitorFilters = useAppStore((state) => state.setMonitorFilters);
  const recentSearches = useAppStore((state) => state.recentSearches);
  const recordRecentSearch = useAppStore((state) => state.recordRecentSearch);
  const packets = useAppStore((state) => state.packets);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [focused, setFocused] = useState(false);
  const [caret, setCaret] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const parsed = useMemo(() => parseSearchQuery(query), [query]);
  const spans = useMemo(() => buildSearchHighlightSpans(query, parsed), [query, parsed]);
  const facets = useMemo(() => captureFacets(packets), [packets]);

  const suggestionInput: SuggestionInput = useMemo(
    () => ({
      raw: query,
      caret,
      packetNames: facets.packetNames,
      packetIds: facets.packetIds,
      states: facets.states,
      sessions: facets.sessions,
      versions: facets.versions,
      recents: recentSearches,
      channels: facets.channels,
    }),
    [query, caret, facets, recentSearches],
  );
  const suggestions = useMemo(() => buildSearchSuggestions(suggestionInput), [suggestionInput]);
  const open = focused && !dismissed && suggestions.length > 0;
  const active = open && activeIndex >= 0 && activeIndex < suggestions.length ? activeIndex : -1;

  const syncScroll = () => {
    const input = inputRef.current;
    const overlay = overlayRef.current;
    if (input && overlay) overlay.scrollLeft = input.scrollLeft;
  };

  // "/" focuses the search input from anywhere outside fields or dialogs.
  useSearchShortcut(inputRef);

  // Reset the suggestion cursor whenever the query text changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: query is the trigger for resetting the cursor
  useEffect(() => {
    setActiveIndex(-1);
  }, [query]);

  useEffect(() => {
    if (active < 0) return;
    const list = listRef.current;
    const option = list?.querySelector<HTMLElement>(`[data-suggestion-index="${active}"]`);
    option?.scrollIntoView({ block: "nearest" });
  }, [active]);

  // Keep the highlight overlay scrolled to the visible portion of the input.
  // biome-ignore lint/correctness/useExhaustiveDependencies: query is the trigger for re-syncing the overlay scroll position
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const input = inputRef.current;
      const overlay = overlayRef.current;
      if (input && overlay) overlay.scrollLeft = input.scrollLeft;
    });
    return () => cancelAnimationFrame(frame);
  }, [query]);

  const updateCaret = () => {
    const input = inputRef.current;
    setCaret(input?.selectionStart ?? query.length);
  };

  const acceptSuggestion = (suggestion: SearchSuggestion) => {
    const next = applySuggestion(query, suggestion);
    setMonitorFilters({ query: next.value });
    setCaret(next.caret);
    setActiveIndex(-1);
    setDismissed(false);
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(next.caret, next.caret);
      syncScroll();
    });
  };

  const clearQuery = () => {
    setMonitorFilters({ query: "" });
    setCaret(0);
    setActiveIndex(-1);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      syncScroll();
    });
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((current) => moveSuggestionIndex(current, delta, suggestions.length));
      return;
    }
    if (open && event.key === "Tab" && active >= 0) {
      const suggestion = suggestions[active];
      if (suggestion) {
        event.preventDefault();
        acceptSuggestion(suggestion);
      }
      return;
    }
    if (event.key === "Enter") {
      const suggestion = open && active >= 0 ? suggestions[active] : undefined;
      if (suggestion) {
        event.preventDefault();
        acceptSuggestion(suggestion);
        return;
      }
      const parsed = parseSearchQuery(query);
      if (parsed.active && !hasBlockingDiagnostics(parsed)) recordRecentSearch(query);
      setDismissed(true);
      setActiveIndex(-1);
      return;
    }
    if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        setDismissed(true);
        setActiveIndex(-1);
        return;
      }
      if (query) {
        event.preventDefault();
        clearQuery();
      } else {
        inputRef.current?.blur();
      }
    }
  };

  return (
    <div className="relative flex min-w-[200px] flex-1 items-center sm:max-w-[560px]">
      <Search
        className="pointer-events-none absolute left-2.5 z-10 size-3.5 text-cream-faint"
        aria-hidden="true"
      />
      <div
        ref={overlayRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-lg text-[12.5px]"
      >
        <div className="inline-flex h-full min-w-max items-center whitespace-pre pl-8 pr-9">
          {query ? (
            spans.map((span) => (
              <span key={`${span.start}-${span.kind}`} className={HIGHLIGHT_CLASS[span.kind]}>
                {query.slice(span.start, span.end)}
              </span>
            ))
          ) : (
            <span className="text-cream-faint/75">{PLACEHOLDER}</span>
          )}
        </div>
      </div>
      <Input
        ref={inputRef}
        id="packet-search"
        type="search"
        role="combobox"
        aria-label="Search packets"
        aria-expanded={open}
        aria-controls="packet-search-suggestions"
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `packet-search-option-${active}` : undefined}
        value={query}
        onChange={(event) => {
          const next = event.target.value;
          setMonitorFilters({ query: next });
          setCaret(event.target.selectionStart ?? next.length);
          setDismissed(false);
          setActiveIndex(-1);
          requestAnimationFrame(syncScroll);
        }}
        onKeyDown={handleKeyDown}
        onKeyUp={updateCaret}
        onClick={updateCaret}
        onSelect={updateCaret}
        onScroll={syncScroll}
        onFocus={(event) => {
          setFocused(true);
          setDismissed(false);
          setActiveIndex(-1);
          setCaret(event.currentTarget.selectionStart ?? query.length);
        }}
        onBlur={() => {
          setFocused(false);
          setDismissed(false);
          setActiveIndex(-1);
        }}
        autoComplete="off"
        spellCheck={false}
        maxLength={2000}
        className="relative h-8 w-full rounded-lg border-line bg-ink/50 pl-8 pr-9 text-[12.5px] text-transparent caret-cream selection:bg-cheese/30 focus:border-cheese/60 focus:bg-ink/50 focus:ring-cheese/15"
        style={{ WebkitTextFillColor: "transparent" }}
      />

      {query ? (
        <IconButton
          label="Clear search"
          icon={<X className="size-3.5" aria-hidden="true" />}
          size="xs"
          onClick={clearQuery}
          className="absolute right-1.5 z-10"
        />
      ) : (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-2 inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-line bg-surface-2 px-1 font-mono text-[10.5px] text-cream-faint"
        >
          /
        </span>
      )}

      {open ? (
        <SearchSuggestionList
          suggestions={suggestions}
          active={active}
          listRef={listRef}
          onActiveChange={setActiveIndex}
          onAccept={acceptSuggestion}
        />
      ) : null}
    </div>
  );
}
