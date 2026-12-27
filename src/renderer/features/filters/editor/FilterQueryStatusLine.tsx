import { Check, CircleAlert, Info, TriangleAlert } from "lucide-react";
import { cn } from "@/renderer/lib/ui/cn";

export function FilterQueryStatusLine({
  tone,
  message,
  id,
  alert = false,
}: {
  tone: "muted" | "error" | "warn" | "ok";
  message: string;
  id?: string;
  alert?: boolean;
}) {
  const Icon =
    tone === "ok" ? Check : tone === "error" ? CircleAlert : tone === "warn" ? TriangleAlert : Info;
  return (
    <p
      id={id}
      role={alert ? "alert" : undefined}
      aria-live={alert ? undefined : "polite"}
      className={cn(
        "flex items-start gap-1.5 text-[11.5px] leading-snug",
        tone === "error"
          ? "text-rose-300"
          : tone === "warn"
            ? "text-amber-200"
            : tone === "ok"
              ? "text-mint"
              : "text-cream-faint",
      )}
    >
      <Icon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{message}</span>
    </p>
  );
}
