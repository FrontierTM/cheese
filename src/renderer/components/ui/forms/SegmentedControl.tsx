import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { useRef } from "react";
import { cn } from "@/renderer/lib/ui/cn";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedRadioProps<T extends string> {
  /** Accessible group name; also used as the visible-tooltip title fallback. */
  label: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  compact?: boolean;
}

/** Compact single-select pill group with roving tabindex and arrow-key support. */
export function SegmentedRadio<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
  compact = false,
}: SegmentedRadioProps<T>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>, index: number) => {
    if (
      event.key !== "ArrowLeft" &&
      event.key !== "ArrowRight" &&
      event.key !== "ArrowUp" &&
      event.key !== "ArrowDown"
    ) {
      return;
    }
    event.preventDefault();
    const delta = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
    const nextIndex = (index + delta + options.length) % options.length;
    const next = options[nextIndex];
    if (!next) return;
    onChange(next.value);
    refs.current[nextIndex]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-line bg-ink/50 p-0.5",
        compact ? "h-7" : "h-8",
        className,
      )}
    >
      {options.map((option, index) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            ref={(element) => {
              refs.current[index] = element;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              "inline-flex items-center rounded-md px-2.5 font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cheese/50",
              compact ? "h-6 text-[11.5px]" : "h-7 text-[12px]",
              active
                ? "bg-surface-4 text-cream shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                : "text-cream-dim hover:bg-white/[0.04] hover:text-cream",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
