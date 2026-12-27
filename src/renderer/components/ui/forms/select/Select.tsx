import type { ButtonHTMLAttributes, Ref } from "react";
import { SelectMenu } from "./SelectMenu.tsx";
import { SelectTrigger } from "./SelectTrigger.tsx";
import type { SelectOption } from "./selectModel.ts";
import { useSelectController } from "./useSelectController.ts";

export type { SelectOption } from "./selectModel.ts";

export interface SelectProps<T extends string = string>
  extends Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    "children" | "className" | "disabled" | "id" | "name" | "onChange" | "type" | "value"
  > {
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  id?: string;
  name?: string;
  disabled?: boolean;
  /** Applied to the outer positioning wrapper. */
  wrapperClassName?: string;
  /** Applied to the trigger button (size, typography, surface). */
  className?: string;
  /** Applied to the popover menu (for example `font-mono`). */
  menuClassName?: string;
  placeholder?: string;
  /** Force the menu search field on or off. Defaults to on for lists longer than 8 options. */
  searchable?: boolean;
  searchPlaceholder?: string;
  searchLabel?: string;
  emptyMessage?: string;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * Accessible custom select: a styled trigger with a portalled listbox popover,
 * full keyboard navigation, optional search for long lists, and type-ahead for
 * short ones. The menu flips and repositions to stay inside the viewport.
 */
export function Select<T extends string = string>({
  value,
  options,
  onChange,
  id,
  name,
  disabled = false,
  wrapperClassName,
  className,
  menuClassName,
  placeholder = "Select an option",
  searchable,
  searchPlaceholder = "Search options…",
  searchLabel,
  emptyMessage = "No options available",
  ref,
  onClick,
  onKeyDown,
  "aria-invalid": ariaInvalid,
  "aria-label": ariaLabel,
  ...rest
}: SelectProps<T>) {
  const invalid = ariaInvalid === true || ariaInvalid === "true";
  const {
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
  } = useSelectController({
    value,
    options,
    onChange,
    disabled,
    placeholder,
    searchable,
    ref,
    onClick,
    onKeyDown,
  });

  const popover = open ? (
    <SelectMenu
      menuRef={mergedMenuRef}
      searchRef={searchRef}
      listRef={listRef}
      optionRefs={optionRefs}
      floatingStyles={floatingStyles}
      placement={placement}
      getFloatingProps={getFloatingProps}
      menuClassName={menuClassName}
      ariaLabel={ariaLabel}
      isSearchable={isSearchable}
      searchLabel={searchLabel}
      searchPlaceholder={searchPlaceholder}
      listboxId={listboxId}
      baseId={baseId}
      query={query}
      filtered={filtered}
      totalOptionCount={options.length}
      value={value}
      activeIndex={activeIndex}
      onQueryChange={handleQueryChange}
      onActiveIndexChange={setActiveIndex}
      onSelect={handleSelect}
      emptyMessage={emptyMessage}
      onKeyDown={handleMenuKeyDown}
      onBlur={handleMenuBlur}
    />
  ) : null;
  return (
    <>
      <SelectTrigger
        {...rest}
        triggerRef={mergedTriggerRef}
        id={id}
        open={open}
        invalid={invalid}
        disabled={disabled}
        listboxId={listboxId}
        name={name}
        value={value}
        selectedIcon={selectedOption?.icon}
        selectedLabel={selectedLabel}
        hasSelection={Boolean(selectedOption)}
        aria-invalid={ariaInvalid}
        aria-label={ariaLabel}
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
        wrapperClassName={wrapperClassName}
        className={className}
      />
      {popover}
    </>
  );
}
