import type { ChangeEvent, ComponentPropsWithRef } from "react";
import { cn } from "@/renderer/lib/ui/cn";

export const textareaBaseClass =
  "w-full min-w-0 resize-y rounded-md border border-line bg-surface-2 px-3 py-2 text-body leading-relaxed text-cream placeholder:text-cream-faint outline-none transition-colors duration-150 hover:border-line-strong focus:border-cheese focus:ring-2 focus:ring-cheese/20 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-rose-500/70 aria-[invalid=true]:focus:border-rose-400 aria-[invalid=true]:focus:ring-rose-500/20";

export interface TextareaProps extends Omit<ComponentPropsWithRef<"textarea">, "className"> {
  className?: string;
  invalid?: boolean;
  /** Convenience callback receiving the next string value (in addition to native `onChange`). */
  onValueChange?: (value: string) => void;
}

/** Multiline input with the shared field styling, invalid tone, and resize handling. */
export function Textarea({
  ref,
  className,
  invalid,
  onValueChange,
  onChange,
  "aria-invalid": ariaInvalid,
  ...rest
}: TextareaProps) {
  const resolvedAriaInvalid = ariaInvalid ?? (invalid ? true : undefined);
  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    onChange?.(event);
    if (!event.defaultPrevented) onValueChange?.(event.target.value);
  };
  return (
    <textarea
      {...rest}
      ref={ref}
      aria-invalid={resolvedAriaInvalid}
      onChange={handleChange}
      className={cn(textareaBaseClass, className)}
    />
  );
}
