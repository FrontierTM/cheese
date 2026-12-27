import type { ReactNode } from "react";
import { cn } from "@/renderer/lib/ui/cn";

export function ImportWarning({
  icon,
  children,
  tone = "amber",
}: {
  icon: ReactNode;
  children: ReactNode;
  tone?: "amber" | "rose";
}) {
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-md border px-3 py-2.5 text-[11.5px] leading-snug",
        tone === "rose"
          ? "border-rose-400/30 bg-rose-500/[0.07] text-rose-100/90"
          : "border-amber-400/30 bg-amber-400/[0.07] text-amber-100/90",
      )}
    >
      <span
        className={cn("mt-px shrink-0", tone === "rose" ? "text-rose-300" : "text-amber-300")}
        aria-hidden="true"
      >
        {icon}
      </span>
      <span className="min-w-0">{children}</span>
    </div>
  );
}
