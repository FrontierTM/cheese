import type { ReactNode } from "react";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  /** Secondary line shown under the label in the menu. */
  description?: string;
  /** Short, right-aligned detail shown in the menu (counts, sizes, versions). */
  meta?: string;
  /** Optional leading icon; also rendered in the trigger while selected. */
  icon?: ReactNode;
  disabled?: boolean;
  /** Extra search terms matched by the menu filter. */
  keywords?: readonly string[];
  /** Optional heading; consecutive options sharing a group are grouped in order. */
  group?: string;
}

export function filterOptions<T extends string>(
  options: readonly SelectOption<T>[],
  query: string,
): SelectOption<T>[] {
  const tokens = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [...options];
  return options.filter((option) => {
    const haystack = [
      option.label,
      option.description ?? "",
      option.meta ?? "",
      option.group ?? "",
      ...(option.keywords ?? []),
    ]
      .join(" ")
      .toLocaleLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

export function firstEnabledIndex<T extends string>(options: readonly SelectOption<T>[]): number {
  return options.findIndex((option) => !option.disabled);
}

/** Prefer the selected option when it is selectable; otherwise the nearest enabled option. */
export function findInitialActive<T extends string>(
  options: readonly SelectOption<T>[],
  value: T,
): number {
  const selectedIndex = options.findIndex((option) => option.value === value);
  if (selectedIndex >= 0) {
    if (!options[selectedIndex]?.disabled) return selectedIndex;
    for (let index = selectedIndex + 1; index < options.length; index += 1) {
      if (!options[index]?.disabled) return index;
    }
    for (let index = selectedIndex - 1; index >= 0; index -= 1) {
      if (!options[index]?.disabled) return index;
    }
    return -1;
  }
  return firstEnabledIndex(options);
}

export function findTypeaheadMatch<T extends string>(
  options: readonly SelectOption<T>[],
  term: string,
  startIndex: number,
): number {
  const needle = term.toLocaleLowerCase();
  if (!needle || options.length === 0) return -1;
  const start = startIndex >= 0 ? startIndex : -1;
  for (let offset = 1; offset <= options.length; offset += 1) {
    const index = (start + offset + options.length) % options.length;
    const option = options[index];
    if (option && !option.disabled && option.label.toLocaleLowerCase().startsWith(needle)) {
      return index;
    }
  }
  return -1;
}

/** Move through enabled options with wrap-around; returns the current index when nothing moves. */
export function stepActiveIndex<T extends string>(
  options: readonly SelectOption<T>[],
  activeIndex: number,
  direction: 1 | -1,
  steps = 1,
): number {
  if (options.length === 0) return activeIndex;
  let index = activeIndex >= 0 ? activeIndex : direction > 0 ? -1 : 0;
  let found = false;
  for (let step = 0; step < steps; step += 1) {
    found = false;
    for (let attempt = 0; attempt < options.length; attempt += 1) {
      index = (index + direction + options.length) % options.length;
      if (!options[index]?.disabled) {
        found = true;
        break;
      }
    }
    if (!found) break;
  }
  return found && options[index] && !options[index]?.disabled ? index : activeIndex;
}

export function jumpActiveIndex<T extends string>(
  options: readonly SelectOption<T>[],
  to: "first" | "last",
): number {
  if (options.length === 0) return -1;
  if (to === "first") return firstEnabledIndex(options);
  for (let index = options.length - 1; index >= 0; index -= 1) {
    if (!options[index]?.disabled) return index;
  }
  return -1;
}

export type SelectMenuKeyAction =
  | { kind: "tab"; backwards: boolean }
  | { kind: "step"; direction: 1 | -1; steps: number }
  | { kind: "jump"; to: "first" | "last" }
  | { kind: "select" }
  | { kind: "typeahead" };

export interface SelectMenuKeyContext {
  isSearchable: boolean;
  shiftKey?: boolean;
  hasModifier?: boolean;
}

/** Map a keydown on the listbox/menu to the navigation action it performs. */
export function resolveMenuKeyAction(
  key: string,
  { isSearchable, shiftKey = false, hasModifier = false }: SelectMenuKeyContext,
): SelectMenuKeyAction | null {
  if (key === "Tab") return { kind: "tab", backwards: shiftKey };
  if (key === "ArrowDown") return { kind: "step", direction: 1, steps: 1 };
  if (key === "ArrowUp") return { kind: "step", direction: -1, steps: 1 };
  if (key === "PageDown") return { kind: "step", direction: 1, steps: 8 };
  if (key === "PageUp") return { kind: "step", direction: -1, steps: 8 };
  if (!isSearchable && key === "Home") return { kind: "jump", to: "first" };
  if (!isSearchable && key === "End") return { kind: "jump", to: "last" };
  if (key === "Enter") return { kind: "select" };
  if (!isSearchable && key === " ") return { kind: "select" };
  if (!isSearchable && key.length === 1 && !hasModifier) return { kind: "typeahead" };
  return null;
}
