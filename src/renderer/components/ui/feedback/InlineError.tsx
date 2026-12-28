import { CircleAlert } from "lucide-react";
import { cn } from "@/renderer/lib/ui/cn";

export interface InlineErrorProps {
  message: string;
  className?: string;
}

/** Compact form/detail error banner with a monospace message. */
export function InlineError({ message, className }: InlineErrorProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-2.5 rounded-md border border-rose-400/30 bg-rose-500/[0.06] px-3 py-2.5 text-caption leading-relaxed text-rose-100",
        className,
      )}
    >
      <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-rose-300" aria-hidden="true" />
      <span className="min-w-0 break-words font-mono">{message}</span>
    </div>
  );
}
