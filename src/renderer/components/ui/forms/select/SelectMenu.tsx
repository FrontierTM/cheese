import { FloatingPortal } from "@floating-ui/react";
import { Check, Search } from "lucide-react";
import type { CSSProperties, FocusEvent, KeyboardEvent, RefObject } from "react";
import { Fragment } from "react";
import { SearchInput } from "@/renderer/components/ui/forms/Input";
import { cn } from "@/renderer/lib/ui/cn";
import type { SelectOption } from "./selectModel.ts";

export interface SelectMenuProps<T extends string> {
  menuRef: ((node: HTMLDivElement | null) => void) | null;
  searchRef: RefObject<HTMLInputElement | null>;
  listRef: RefObject<HTMLDivElement | null>;
  optionRefs: RefObject<Array<HTMLDivElement | null>>;
  floatingStyles: CSSProperties;
  placement: string;
  getFloatingProps: () => Record<string, unknown>;
  menuClassName?: string;
  ariaLabel?: string;
  isSearchable: boolean;
  searchLabel?: string;
  searchPlaceholder: string;
  listboxId: string;
  baseId: string;
  query: string;
  filtered: readonly SelectOption<T>[];
  totalOptionCount: number;
  value: T;
  activeIndex: number;
  onQueryChange: (next: string) => void;
  onActiveIndexChange: (index: number) => void;
  onSelect: (option: SelectOption<T>) => void;
  emptyMessage: string;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  onBlur: (event: FocusEvent<HTMLDivElement>) => void;
}

export function SelectMenu<T extends string>({
  menuRef,
  searchRef,
  listRef,
  optionRefs,
  floatingStyles,
  placement,
  getFloatingProps,
  menuClassName,
  ariaLabel,
  isSearchable,
  searchLabel,
  searchPlaceholder,
  listboxId,
  baseId,
  query,
  filtered,
  totalOptionCount,
  value,
  activeIndex,
  onQueryChange,
  onActiveIndexChange,
  onSelect,
  emptyMessage,
  onKeyDown,
  onBlur,
}: SelectMenuProps<T>) {
  const activeOption = activeIndex >= 0 ? filtered[activeIndex] : undefined;
  const activeOptionId = activeOption ? `${baseId}-option-${activeIndex}` : undefined;
  const filteredCountLabel =
    filtered.length === totalOptionCount
      ? `${totalOptionCount} ${totalOptionCount === 1 ? "option" : "options"}`
      : `${filtered.length} of ${totalOptionCount}`;
  const menuSide = placement.startsWith("top") ? "top" : "bottom";

  return (
    <FloatingPortal>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: popup container forwards key and blur events to the inner listbox */}
      <div
        {...getFloatingProps()}
        ref={menuRef}
        data-select-menu=""
        data-side={menuSide}
        style={{ ...floatingStyles, zIndex: 90 }}
        className={cn(
          "flex flex-col overflow-hidden rounded-lg border border-line-strong bg-surface-3 text-cream shadow-pop outline-none",
          menuClassName,
        )}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
      >
        {isSearchable ? (
          <div className="shrink-0 border-b border-line p-1.5">
            <SearchInput
              ref={searchRef}
              role="combobox"
              aria-label={searchLabel ?? (ariaLabel ? `Search ${ariaLabel}` : "Search options")}
              aria-expanded="true"
              aria-controls={listboxId}
              aria-autocomplete="list"
              aria-activedescendant={activeOptionId}
              value={query}
              onValueChange={onQueryChange}
              placeholder={searchPlaceholder}
              autoComplete="off"
              spellCheck={false}
              wrapperClassName="w-full"
              clearLabel="Clear search"
              className="h-8 w-full pl-8 pr-7 text-label"
            />
          </div>
        ) : null}

        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel ?? "Options"}
          tabIndex={-1}
          aria-activedescendant={!isSearchable ? activeOptionId : undefined}
          className="relative min-h-0 flex-auto overflow-y-auto overscroll-contain p-1 outline-none"
        >
          {filtered.length > 0 ? (
            filtered.map((option, index) => {
              const previous = index > 0 ? filtered[index - 1] : undefined;
              const showGroup = Boolean(option.group) && option.group !== previous?.group;
              const selected = option.value === value;
              const active = index === activeIndex;
              return (
                <Fragment key={option.value}>
                  {showGroup ? (
                    <div
                      role="presentation"
                      className="px-2.5 pb-1 pt-2 text-caption font-medium text-cream-faint"
                    >
                      {option.group}
                    </div>
                  ) : null}
                  <div
                    ref={(node) => {
                      optionRefs.current[index] = node;
                    }}
                    id={`${baseId}-option-${index}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={selected}
                    aria-disabled={option.disabled || undefined}
                    title={
                      option.description || option.label.length > 32 ? option.label : undefined
                    }
                    onMouseDown={(event) => event.preventDefault()}
                    onPointerMove={() => {
                      if (!option.disabled && activeIndex !== index) onActiveIndexChange(index);
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      event.stopPropagation();
                      onSelect(option);
                    }}
                    onClick={() => onSelect(option)}
                    className={cn(
                      "flex select-none items-center gap-2 rounded px-2.5 py-2 text-body leading-tight transition-colors",
                      option.disabled ? "cursor-not-allowed opacity-40" : "cursor-pointer",
                      selected ? "text-cream" : "text-cream-dim",
                      active && !option.disabled
                        ? selected
                          ? "bg-cheese/[0.14]"
                          : "bg-white/[0.065]"
                        : selected
                          ? "bg-cheese/[0.08]"
                          : "",
                      !option.disabled && !active && !selected ? "hover:bg-white/[0.04]" : "",
                    )}
                  >
                    {option.icon ? (
                      <span
                        className="inline-flex size-4 shrink-0 items-center justify-center text-cream-faint"
                        aria-hidden="true"
                      >
                        {option.icon}
                      </span>
                    ) : null}
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          "block truncate",
                          selected && "font-medium text-cream",
                          active && "text-cream",
                        )}
                      >
                        {option.label}
                      </span>
                      {option.description ? (
                        <span className="mt-0.5 block truncate text-caption leading-snug text-cream-faint">
                          {option.description}
                        </span>
                      ) : null}
                    </span>
                    {option.meta ? (
                      <span className="shrink-0 font-mono text-caption tabular-nums text-cream-faint">
                        {option.meta}
                      </span>
                    ) : null}
                    <span
                      className={cn(
                        "inline-flex size-4 shrink-0 items-center justify-center",
                        selected ? "text-cheese-soft" : "text-transparent",
                      )}
                      aria-hidden="true"
                    >
                      <Check className="size-3.5" strokeWidth={2.5} />
                    </span>
                  </div>
                </Fragment>
              );
            })
          ) : (
            <div role="presentation" className="px-3 py-6 text-center">
              <Search className="mx-auto size-4 text-cream-faint" aria-hidden="true" />
              <p className="mt-2 break-words text-label leading-snug text-cream-dim">
                {query.trim() ? `No options match “${query.trim()}”` : emptyMessage}
              </p>
              {query.trim() ? (
                <p className="mt-1 text-caption leading-snug text-cream-faint">
                  Try a different search term.
                </p>
              ) : null}
            </div>
          )}
        </div>

        {isSearchable ? (
          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-line px-2.5 py-1.5 text-caption leading-none text-cream-faint">
            <span className="tabular-nums" aria-live="polite">
              {filteredCountLabel}
            </span>
            <span className="whitespace-nowrap">↑↓ navigate · ↵ select · esc close</span>
          </div>
        ) : null}
      </div>
    </FloatingPortal>
  );
}
