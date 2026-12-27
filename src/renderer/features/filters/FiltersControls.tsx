import { CircleAlert } from "lucide-react";
import { Select, type SelectProps } from "@/renderer/components/ui/forms/select/Select";
import { CARD_HEADER_CLASS } from "@/renderer/components/ui/layout/Card";
import { cn } from "@/renderer/lib/ui/cn";

/** Header row shared by card lists and pages. */
export const CARD_HEADER = CARD_HEADER_CLASS;

/** Read-only code well for query strings. */
export const CODE_WELL =
  "rounded-md border border-line bg-ink px-2.5 py-1.5 font-mono text-caption leading-relaxed text-cream-dim";

/** Inline validation error with the standard alert icon and rose tone. */
export function FieldError({ id, message }: { id?: string; message: string }) {
  return (
    <p
      id={id}
      role="alert"
      className="flex items-start gap-1.5 text-caption leading-snug text-rose-300"
    >
      <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{message}</span>
    </p>
  );
}

export type FilterSelectProps<T extends string = string> = SelectProps<T>;

/** Filters-page select: the shared custom select at the compact editor size. */
export function FilterSelect<T extends string = string>({
  className,
  ...rest
}: FilterSelectProps<T>) {
  return <Select {...rest} className={cn("h-9 text-label", className)} />;
}
