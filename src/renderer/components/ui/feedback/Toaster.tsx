import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { cn } from "@/renderer/lib/ui/cn";
import { type ToastItem, useAppStore } from "@/renderer/store/appStore";

const KIND_META = {
  success: {
    icon: CircleCheck,
    tile: "border-mint/30 bg-mint/10 text-mint",
    bar: "bg-mint/70",
  },
  error: {
    icon: CircleAlert,
    tile: "border-rose-400/30 bg-rose-500/10 text-rose-300",
    bar: "bg-rose-400/80",
  },
  info: {
    icon: Info,
    tile: "border-sky-400/30 bg-sky-400/10 text-sky-300",
    bar: "bg-sky-400/70",
  },
} as const;

export function Toaster() {
  const toasts = useAppStore((state) => state.toasts);
  const dismissToast = useAppStore((state) => state.dismissToast);
  const view = useAppStore((state) => state.view);
  const reduceMotion = useReducedMotion();

  return (
    <section
      aria-label="Notifications"
      className={cn(
        "pointer-events-none fixed right-4 z-[80] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2",
        // Keep toasts clear of the monitor's action bar controls.
        view === "monitor" ? "bottom-[70px]" : "bottom-4",
      )}
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => (
          <ToastCard
            key={toast.id}
            toast={toast}
            reduceMotion={reduceMotion === true}
            onDismiss={dismissToast}
          />
        ))}
      </AnimatePresence>
    </section>
  );
}

function ToastCard({
  toast,
  reduceMotion,
  onDismiss,
}: {
  toast: ToastItem;
  reduceMotion: boolean;
  onDismiss: (id: number) => void;
}) {
  const meta = KIND_META[toast.kind];
  const Icon = meta.icon;

  return (
    <motion.div
      layout={!reduceMotion}
      role={toast.kind === "error" ? "alert" : "status"}
      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: 28, scale: 0.98 }}
      transition={{ duration: reduceMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
      className="pointer-events-auto relative overflow-hidden rounded-xl border border-white/[0.08] bg-surface-3/95 p-3 pr-9 shadow-pop backdrop-blur-xl"
    >
      <div className="flex items-start gap-2.5">
        <span
          className={cn(
            "mt-px inline-flex size-7 shrink-0 items-center justify-center rounded-md border",
            meta.tile,
          )}
        >
          <Icon className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1 pt-0.5">
          <p className="break-words text-[13px] font-medium leading-snug text-cream">
            {toast.title}
          </p>
          {toast.description ? (
            <p className="mt-1 break-words text-[12px] leading-snug text-cream-dim">
              {toast.description}
            </p>
          ) : null}
        </div>
      </div>

      <IconButton
        label="Dismiss notification"
        icon={<X className="size-3.5" aria-hidden="true" />}
        onClick={() => onDismiss(toast.id)}
        className="absolute right-2 top-2 size-6 rounded-[5px]"
      />

      {reduceMotion ? null : (
        <motion.span
          aria-hidden="true"
          className={cn("absolute inset-x-0 bottom-0 h-[2px] origin-left", meta.bar)}
          initial={{ scaleX: 1 }}
          animate={{ scaleX: 0 }}
          transition={{ duration: toast.durationMs / 1000, ease: "linear" }}
        />
      )}
    </motion.div>
  );
}
