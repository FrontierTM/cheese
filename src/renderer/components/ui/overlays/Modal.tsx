import { FocusTrap } from "focus-trap-react";
import { motion, useReducedMotion } from "motion/react";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/renderer/lib/ui/cn";

/** Open dialogs in mount order; only the top-most one reacts to Escape. */
const modalStack: symbol[] = [];

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  describedBy?: string;
  /** Element focused on open. Defaults to the dialog container itself. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  layer?: "base" | "top";
  className?: string;
  children: ReactNode;
}

export function Modal(props: ModalProps) {
  if (!props.open) return null;
  return createPortal(<ModalSurface {...props} />, document.body);
}

function ModalSurface({
  onClose,
  labelledBy,
  describedBy,
  initialFocusRef,
  layer = "base",
  className,
  children,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const stackId = useRef<symbol>(Symbol("modal"));
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const reduceMotion = useReducedMotion();

  // FocusTrap owns Tab cycling, initial focus, nested-trap pausing, and focus
  // restoration. Escape stays in capture phase so it closes only the top-most
  // dialog without bubbling to an underlying modal.
  useEffect(() => {
    const id = stackId.current;
    modalStack.push(id);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== id || event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    };

    document.addEventListener("keydown", handleKeyDown, true);

    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
      const index = modalStack.indexOf(id);
      if (index >= 0) modalStack.splice(index, 1);
    };
  }, []);

  return (
    <FocusTrap
      focusTrapOptions={{
        initialFocus: () => initialFocusRef?.current ?? panelRef.current ?? false,
        fallbackFocus: () => panelRef.current!,
        preventScroll: true,
        escapeDeactivates: false,
        allowOutsideClick: true,
        delayReturnFocus: false,
      }}
    >
      <motion.div
        className="fixed inset-0 flex items-center justify-center overflow-y-auto p-4 sm:p-6"
        style={{ zIndex: layer === "top" ? 70 : 50 }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: reduceMotion ? 0 : 0.16, ease: "easeOut" }}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onCloseRef.current();
        }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 bg-[#030405]/75 backdrop-blur-sm"
        />
        <motion.div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={labelledBy}
          aria-describedby={describedBy}
          tabIndex={-1}
          className={cn(
            "relative my-auto w-full rounded-2xl border border-white/[0.08] bg-surface shadow-pop outline-none ring-1 ring-black/50",
            className,
          )}
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.975 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: reduceMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
        >
          {children}
        </motion.div>
      </motion.div>
    </FocusTrap>
  );
}
