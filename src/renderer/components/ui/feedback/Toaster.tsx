import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { cn } from "@/renderer/lib/ui/cn";
import { type ToastItem, useAppStore } from "@/renderer/store/appStore";

const KIND_META = {
  success: {
    icon: CircleCheck,
    iconClass: "text-mint",
  },
  error: {
    icon: CircleAlert,
    iconClass: "text-rose-300",
  },
  info: {
    icon: Info,
    iconClass: "text-sky-300",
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
      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: 20 }}
      transition={{ duration: reduceMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
      className="pointer-events-auto relative flex items-start gap-2.5 rounded-lg border border-line-strong bg-surface-3 p-3 pr-9 shadow-pop"
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", meta.iconClass)} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="break-words text-body font-medium leading-snug text-cream">{toast.title}</p>
        {toast.description ? (
          <p className="mt-1 break-words font-minecraft text-body leading-snug text-cream-dim">
            {toast.description}
          </p>
        ) : null}
      </div>

      <IconButton
        label="Dismiss notification"
        icon={<X className="size-3.5" aria-hidden="true" />}
        onClick={() => onDismiss(toast.id)}
        className="absolute right-2 top-2 size-6"
      />
    </motion.div>
  );
}
