import { Search, X } from "lucide-react";
import {
  type ChangeEvent,
  type ComponentPropsWithRef,
  type ReactNode,
  useCallback,
  useRef,
} from "react";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { cn } from "@/renderer/lib/ui/cn";

export const inputBaseClass =
  "h-10 w-full min-w-0 rounded-lg border border-line bg-surface-2/70 px-3 text-[13px] text-cream placeholder:text-cream-faint/70 outline-none transition-[border-color,box-shadow,background-color] duration-150 hover:border-line-strong focus:border-cheese/60 focus:bg-surface-2 focus:ring-[3px] focus:ring-cheese/15 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-rose-500/60 aria-[invalid=true]:focus:border-rose-400 aria-[invalid=true]:focus:ring-rose-500/15";

export interface InputProps extends Omit<ComponentPropsWithRef<"input">, "className"> {
  className?: string;
  invalid?: boolean;
  /** Convenience callback receiving the next string value (in addition to native `onChange`). */
  onValueChange?: (value: string) => void;
}

/** Custom text/number/search input with the shared dark field styling and invalid tone. */
export function Input({
  ref,
  className,
  invalid,
  onValueChange,
  onChange,
  "aria-invalid": ariaInvalid,
  ...rest
}: InputProps) {
  const resolvedAriaInvalid = ariaInvalid ?? (invalid ? true : undefined);
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange?.(event);
    if (!event.defaultPrevented) onValueChange?.(event.target.value);
  };
  return (
    <input
      {...rest}
      ref={ref}
      aria-invalid={resolvedAriaInvalid}
      onChange={handleChange}
      className={cn(inputBaseClass, className)}
    />
  );
}

export interface SearchInputProps extends Omit<InputProps, "type" | "value"> {
  /** Controlled value; the clear affordance appears whenever it is non-empty. */
  value: string;
  /** Applied to the relative wrapper (width/layout). */
  wrapperClassName?: string;
  clearLabel?: string;
  onClear?: () => void;
  icon?: ReactNode;
}

/** Custom search field with a leading search icon and clear button. */
export function SearchInput({
  ref,
  value,
  className,
  wrapperClassName,
  clearLabel = "Clear search",
  onClear,
  icon,
  onChange,
  onValueChange,
  placeholder = "Search…",
  ...rest
}: SearchInputProps) {
  const innerRef = useRef<HTMLInputElement | null>(null);
  const setRef = useCallback(
    (node: HTMLInputElement | null) => {
      innerRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) (ref as { current: HTMLInputElement | null }).current = node;
    },
    [ref],
  );

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange?.(event);
    if (!event.defaultPrevented) onValueChange?.(event.target.value);
  };

  const handleClear = () => {
    if (onClear) onClear();
    else onValueChange?.("");
    innerRef.current?.focus({ preventScroll: true });
  };

  return (
    <div className={cn("relative flex min-w-0 items-center", wrapperClassName)}>
      {icon ?? (
        <Search
          className="pointer-events-none absolute left-2.5 z-10 size-3.5 text-cream-faint"
          aria-hidden="true"
        />
      )}
      <Input
        {...rest}
        ref={setRef}
        type="search"
        value={value}
        onChange={handleChange}
        placeholder={placeholder}
        className={cn("pl-8 pr-8", className)}
      />
      {value.length > 0 ? (
        <IconButton
          label={clearLabel}
          icon={<X className="size-3.5" aria-hidden="true" />}
          size="xs"
          onMouseDown={(event) => event.preventDefault()}
          onClick={handleClear}
          className="absolute right-1.5 top-1/2 -translate-y-1/2"
        />
      ) : null}
    </div>
  );
}
