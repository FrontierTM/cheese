import { ChevronDown } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/renderer/lib/ui/cn";

const TRIGGER_BASE =
  "group flex h-10 w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg border bg-surface-2/70 pl-3 pr-2.5 text-left text-[13px] font-medium text-cream outline-none transition-[border-color,box-shadow,background-color,color] duration-150 disabled:cursor-not-allowed disabled:opacity-50";

const TRIGGER_TONE =
  "border-line hover:border-line-strong hover:bg-surface-2 focus-visible:border-cheese/60 focus-visible:ring-[3px] focus-visible:ring-cheese/15 data-[state=open]:border-cheese/60 data-[state=open]:bg-surface-2 data-[state=open]:ring-[3px] data-[state=open]:ring-cheese/15";

const TRIGGER_INVALID_TONE =
  "border-rose-500/60 focus-visible:border-rose-400 focus-visible:ring-[3px] focus-visible:ring-rose-500/15 data-[state=open]:border-rose-400 data-[state=open]:ring-[3px] data-[state=open]:ring-rose-500/15";

interface SelectTriggerProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  triggerRef: Ref<HTMLButtonElement>;
  open: boolean;
  invalid: boolean;
  listboxId: string;
  selectedIcon?: ReactNode;
  selectedLabel: string;
  hasSelection: boolean;
  value: string;
  wrapperClassName?: string;
  name?: string;
}

/** Styled select trigger button plus optional hidden form input. */
export function SelectTrigger({
  triggerRef,
  open,
  invalid,
  listboxId,
  selectedIcon,
  selectedLabel,
  hasSelection,
  value,
  wrapperClassName,
  name,
  className,
  ...buttonProps
}: SelectTriggerProps) {
  return (
    <div className={cn("relative min-w-0", wrapperClassName)}>
      {name ? <input type="hidden" name={name} value={value} /> : null}
      <button
        {...buttonProps}
        ref={triggerRef}
        type="button"
        data-select-trigger=""
        data-state={open ? "open" : "closed"}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        className={cn(TRIGGER_BASE, invalid ? TRIGGER_INVALID_TONE : TRIGGER_TONE, className)}
      >
        {selectedIcon ? (
          <span
            className="inline-flex size-4 shrink-0 items-center justify-center text-cream-dim"
            aria-hidden="true"
          >
            {selectedIcon}
          </span>
        ) : null}
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            hasSelection ? "text-cream" : "font-normal text-cream-faint",
          )}
        >
          {selectedLabel}
        </span>
        <ChevronDown
          className={cn(
            "size-4 shrink-0 transition-transform duration-150",
            open ? "rotate-180 text-cheese-soft" : "text-cream-faint",
          )}
          aria-hidden="true"
        />
      </button>
    </div>
  );
}
