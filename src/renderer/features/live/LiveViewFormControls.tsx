import type { ReactNode } from "react";
import { Label } from "@/renderer/components/ui/forms/Label";
import { Switch } from "@/renderer/components/ui/forms/Switch";
import { cn } from "@/renderer/lib/ui/cn";

const HINT_CLASS = "font-minecraft text-label leading-snug text-cream-faint";

export function LiveViewControlGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-t border-line px-4 py-4 first:border-t-0">
      <h3 className="text-caption font-semibold uppercase tracking-[0.12em] text-cream-faint">
        {title}
      </h3>
      {children}
    </section>
  );
}

export interface LiveViewRangeControlProps {
  id: string;
  label: string;
  /** Formatted current value shown beside the label. */
  display: string;
  value: number;
  min: number;
  max: number;
  step: number;
  hint?: string;
  onChange: (value: number) => void;
}

export function LiveViewRangeControl({
  id,
  label,
  display,
  value,
  min,
  max,
  step,
  hint,
  onChange,
}: LiveViewRangeControlProps) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        <span className="font-mono text-label tabular-nums text-cream-dim">{display}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-full cursor-pointer accent-cheese"
      />
      {hint ? (
        <p id={`${id}-hint`} className={HINT_CLASS}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export interface LiveViewToggleRowProps {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

export function LiveViewToggleRow({
  id,
  label,
  description,
  checked,
  disabled,
  onChange,
}: LiveViewToggleRowProps) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <Label htmlFor={id} className={cn(disabled && "opacity-50")}>
          {label}
        </Label>
        <p id={`${id}-hint`} className={cn("mt-1", HINT_CLASS, disabled && "opacity-50")}>
          {description}
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        onChange={onChange}
        label={label}
        disabled={disabled}
        aria-describedby={`${id}-hint`}
      />
    </div>
  );
}
