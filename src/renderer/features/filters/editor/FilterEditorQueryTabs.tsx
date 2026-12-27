import { ListFilter } from "lucide-react";
import type { KeyboardEvent as ReactKeyboardEvent, Ref } from "react";
import { cn } from "@/renderer/lib/ui/cn";
import type { EditorMode } from "./filterDraft";

const TAB_BASE =
  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cheese/50";

interface FilterEditorQueryTabsProps {
  mode: EditorMode;
  builderTabRef: Ref<HTMLButtonElement>;
  queryTabRef: Ref<HTMLButtonElement>;
  onSelectMode: (mode: EditorMode) => void;
  onTabKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>, tab: EditorMode) => void;
}

/** Builder/Query mode switcher for the filter editor. */
export function FilterEditorQueryTabs({
  mode,
  builderTabRef,
  queryTabRef,
  onSelectMode,
  onTabKeyDown,
}: FilterEditorQueryTabsProps) {
  return (
    <div
      role="tablist"
      aria-label="Query editor mode"
      className="inline-flex items-center gap-0.5 rounded-lg border border-line/80 bg-ink/40 p-0.5"
    >
      <button
        ref={builderTabRef}
        type="button"
        role="tab"
        id="filter-tab-builder"
        aria-selected={mode === "builder"}
        aria-controls="filter-panel-builder"
        tabIndex={mode === "builder" ? 0 : -1}
        onClick={() => onSelectMode("builder")}
        onKeyDown={(event) => onTabKeyDown(event, "builder")}
        className={cn(
          TAB_BASE,
          mode === "builder"
            ? "bg-surface-4 text-cream shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
            : "text-cream-dim hover:text-cream",
        )}
      >
        <ListFilter
          className={cn("size-3.5", mode === "builder" ? "text-cheese-soft" : "text-cream-faint")}
          aria-hidden="true"
        />
        Builder
      </button>
      <button
        ref={queryTabRef}
        type="button"
        role="tab"
        id="filter-tab-query"
        aria-selected={mode === "query"}
        aria-controls="filter-panel-query"
        tabIndex={mode === "query" ? 0 : -1}
        onClick={() => onSelectMode("query")}
        onKeyDown={(event) => onTabKeyDown(event, "query")}
        className={cn(
          TAB_BASE,
          mode === "query"
            ? "bg-surface-4 text-cream shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
            : "text-cream-dim hover:text-cream",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "font-mono text-[11px] font-semibold",
            mode === "query" ? "text-cheese-soft" : "text-cream-faint",
          )}
        >
          {">_"}
        </span>
        Query
      </button>
    </div>
  );
}
