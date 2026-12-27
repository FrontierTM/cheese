import {
  autoUpdate,
  flip,
  offset,
  shift,
  size,
  useDismiss,
  useFloating,
  useInteractions,
  useMergeRefs,
} from "@floating-ui/react";
import {
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useEventListener } from "usehooks-ts";
import { focusAdjacent } from "./selectFocus.ts";
import {
  filterOptions,
  findInitialActive,
  findTypeaheadMatch,
  jumpActiveIndex,
  resolveMenuKeyAction,
  type SelectOption,
  stepActiveIndex,
} from "./selectModel.ts";

const SEARCH_THRESHOLD = 8;
const MENU_GAP = 6;
const EDGE_MARGIN = 8;
const MAX_MENU_WIDTH = 440;
const MAX_MENU_HEIGHT = 360;

interface UseSelectControllerOptions<T extends string> {
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  disabled: boolean;
  placeholder: string;
  searchable?: boolean;
  ref?: Ref<HTMLButtonElement>;
  onClick?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
}

/** State, focus management, floating placement, and keyboard handling for Select. */
export function useSelectController<T extends string>({
  value,
  options,
  onChange,
  disabled,
  placeholder,
  searchable,
  ref,
  onClick,
  onKeyDown,
}: UseSelectControllerOptions<T>) {
  const isSearchable = searchable ?? options.length > SEARCH_THRESHOLD;
  const baseId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const listboxId = `${baseId}-listbox`;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLDivElement | null>>([]);
  const openRef = useRef(false);
  const typeaheadRef = useRef("");
  const typeaheadTimerRef = useRef<number | null>(null);

  const selectedOption = useMemo(
    () => options.find((option) => option.value === value),
    [options, value],
  );
  const selectedLabel = selectedOption?.label ?? placeholder;
  const filtered = useMemo(
    () => (isSearchable ? filterOptions(options, query) : [...options]),
    [isSearchable, options, query],
  );

  const closeMenu = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    setQuery("");
    setActiveIndex(-1);
    typeaheadRef.current = "";
    if (typeaheadTimerRef.current !== null) {
      window.clearTimeout(typeaheadTimerRef.current);
      typeaheadTimerRef.current = null;
    }
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  }, []);

  const { refs, floatingStyles, context, placement } = useFloating<HTMLButtonElement>({
    open,
    onOpenChange: (next) => {
      if (!next) closeMenu(false);
    },
    placement: "bottom-start",
    strategy: "fixed",
    transform: false,
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(MENU_GAP),
      flip({ padding: EDGE_MARGIN, fallbackPlacements: ["top-start"] }),
      shift({ padding: EDGE_MARGIN }),
      size({
        padding: EDGE_MARGIN,
        apply({ rects, availableWidth, availableHeight, elements }) {
          const maxWidth = Math.max(
            rects.reference.width,
            Math.min(MAX_MENU_WIDTH, availableWidth),
          );
          elements.floating.style.minWidth = `${rects.reference.width}px`;
          elements.floating.style.maxWidth = `${maxWidth}px`;
          elements.floating.style.maxHeight = `${Math.max(72, Math.min(MAX_MENU_HEIGHT, availableHeight))}px`;
        },
      }),
    ],
  });
  const dismiss = useDismiss(context, {
    outsidePress: true,
    outsidePressEvent: "pointerdown",
    escapeKey: false,
    capture: { outsidePress: true },
  });
  const { getFloatingProps } = useInteractions([dismiss]);
  const mergedTriggerRef = useMergeRefs([refs.setReference, triggerRef, ref]);
  const mergedMenuRef = useMergeRefs([refs.setFloating, menuRef]);

  const openMenu = useCallback(
    (initial?: { query?: string; startChar?: string }) => {
      if (disabled) return;

      if (isSearchable) {
        const nextQuery = initial?.query ?? "";
        const nextFiltered = nextQuery ? filterOptions(options, nextQuery) : options;
        setQuery(nextQuery);
        setActiveIndex(findInitialActive(nextFiltered, value));
      } else {
        setQuery("");
        let nextActive = findInitialActive(options, value);
        if (initial?.startChar) {
          const match = findTypeaheadMatch(options, initial.startChar, nextActive);
          if (match >= 0) nextActive = match;
        }
        setActiveIndex(nextActive);
      }
      setOpen(true);
    },
    [disabled, isSearchable, options, value],
  );

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(
    () => () => {
      if (typeaheadTimerRef.current !== null) window.clearTimeout(typeaheadTimerRef.current);
    },
    [],
  );

  // Keep the active option valid when options change or a search narrows the list.
  useEffect(() => {
    if (!open) return;
    setActiveIndex((current) => {
      const currentOption = filtered[current];
      if (currentOption && !currentOption.disabled) return current;
      return findInitialActive(filtered, value);
    });
  }, [open, filtered, value]);

  // Move focus into the popover once it mounts.
  useEffect(() => {
    if (!open) return;
    if (isSearchable) {
      const input = searchRef.current;
      input?.focus({ preventScroll: true });
      if (input && input.value.length > 0)
        input.setSelectionRange(input.value.length, input.value.length);
    } else {
      listRef.current?.focus({ preventScroll: true });
    }
  }, [open, isSearchable]);

  // Keep the active option visible inside the scrolling listbox.
  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const option = filtered[activeIndex];
    const container = listRef.current;
    const optionNode = optionRefs.current[activeIndex];
    if (!option || !container || !optionNode) return;
    const optionTop = optionNode.offsetTop;
    const optionBottom = optionTop + optionNode.offsetHeight;
    const viewTop = container.scrollTop;
    const viewBottom = viewTop + container.clientHeight;
    if (optionTop < viewTop) {
      container.scrollTop = Math.max(0, optionTop - 4);
    } else if (optionBottom > viewBottom) {
      container.scrollTop = optionBottom - container.clientHeight + 4;
    }
  }, [open, activeIndex, filtered]);

  // Escape closes the select without dismissing a surrounding modal.
  useEventListener(
    "keydown",
    (event) => {
      if (!open || event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    },
    undefined,
    true,
  );

  const handleSelect = useCallback(
    (option: SelectOption<T>) => {
      if (option.disabled) return;
      if (option.value !== value) onChange(option.value);
      closeMenu(true);
    },
    [closeMenu, onChange, value],
  );

  const stepActive = useCallback(
    (direction: 1 | -1, steps = 1) => {
      setActiveIndex((current) => stepActiveIndex(filtered, current, direction, steps));
    },
    [filtered],
  );

  const jumpActive = useCallback(
    (to: "first" | "last") => {
      const index = jumpActiveIndex(filtered, to);
      if (index >= 0) setActiveIndex(index);
    },
    [filtered],
  );

  const handleQueryChange = (next: string) => {
    setQuery(next);
    const nextFiltered = next ? filterOptions(options, next) : options;
    setActiveIndex(findInitialActive(nextFiltered, value));
  };

  const handleTriggerClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || disabled) return;
    if (open) closeMenu(true);
    else openMenu();
  };

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented || disabled) return;
    if (open) return;
    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "Enter" ||
      event.key === " "
    ) {
      event.preventDefault();
      openMenu();
      return;
    }
    if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      openMenu(isSearchable ? { query: event.key } : { startChar: event.key });
    }
  };

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const action = resolveMenuKeyAction(event.key, {
      isSearchable,
      shiftKey: event.shiftKey,
      hasModifier: event.metaKey || event.ctrlKey || event.altKey,
    });
    if (!action) return;
    event.preventDefault();
    if (action.kind === "tab") {
      event.stopPropagation();
      closeMenu(false);
      focusAdjacent(triggerRef.current, action.backwards);
      return;
    }
    if (action.kind === "step") {
      stepActive(action.direction, action.steps);
      return;
    }
    if (action.kind === "jump") {
      jumpActive(action.to);
      return;
    }
    if (action.kind === "select") {
      const option = filtered[activeIndex];
      if (option) handleSelect(option);
      return;
    }
    typeaheadRef.current += event.key.toLocaleLowerCase();
    if (typeaheadTimerRef.current !== null) window.clearTimeout(typeaheadTimerRef.current);
    typeaheadTimerRef.current = window.setTimeout(() => {
      typeaheadRef.current = "";
      typeaheadTimerRef.current = null;
    }, 600);
    const match = findTypeaheadMatch(filtered, typeaheadRef.current, activeIndex);
    if (match >= 0) setActiveIndex(match);
  };

  const handleMenuBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next && (menuRef.current?.contains(next) || triggerRef.current?.contains(next))) return;
    if (next) {
      if (openRef.current) closeMenu(false);
      return;
    }
    // `relatedTarget` is null when clicking non-focusable menu chrome (padding,
    // footer, scrollbar) as well as when the window loses focus. Refocus the
    // menu only if the document still has focus and nothing else took it.
    window.setTimeout(() => {
      if (!openRef.current) return;
      const active = document.activeElement;
      if (active && (menuRef.current?.contains(active) || triggerRef.current?.contains(active))) {
        return;
      }
      if (!document.hasFocus()) return;
      if (isSearchable) searchRef.current?.focus({ preventScroll: true });
      else listRef.current?.focus({ preventScroll: true });
    }, 0);
  };

  return {
    open,
    query,
    activeIndex,
    setActiveIndex,
    isSearchable,
    baseId,
    listboxId,
    selectedOption,
    selectedLabel,
    filtered,
    floatingStyles,
    placement,
    getFloatingProps,
    mergedTriggerRef,
    mergedMenuRef,
    searchRef,
    listRef,
    optionRefs,
    handleTriggerClick,
    handleTriggerKeyDown,
    handleQueryChange,
    handleSelect,
    handleMenuKeyDown,
    handleMenuBlur,
  };
}
