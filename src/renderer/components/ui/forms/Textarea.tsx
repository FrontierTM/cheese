import type { ChangeEvent, ComponentPropsWithRef } from "react";
import { cn } from "@/renderer/lib/ui/cn";

export const textareaBaseClass =
  "w-full min-w-0 resize-y rounded-lg border border-line bg-surface-2/70 px-3 py-2 text-[13px] leading-relaxed text-cream placeholder:text-cream-faint/70 outline-none transition-[border-color,box-shadow,background-color] duration-150 hover:border-line-strong focus:border-cheese/60 focus:bg-surface-2 focus:ring-[3px] focus:ring-cheese/15 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-rose-500/60 aria-[invalid=true]:focus:border-rose-400 aria-[invalid=true]:focus:ring-rose-500/15";

export interface TextareaProps extends Omit<ComponentPropsWithRef<"textarea">, "className"> {
  className?: string;
  invalid?: boolean;
  /** Convenience callback receiving the next string value (in addition to native `onChange`). */
  onValueChange?: (value: string) => void;
}

/** Custom multiline input with the shared dark field styling, invalid tone, and resize handling. */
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
