import { X } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";

export interface ModalHeaderProps {
  eyebrow: string;
  title: ReactNode;
  titleId?: string;
  description?: ReactNode;
  descriptionId?: string;
  closeLabel: string;
  onClose: () => void;
  closeDisabled?: boolean;
}

/** Standard dialog header with eyebrow, title, description, and close button. */
export function ModalHeader({
  eyebrow,
  title,
  titleId,
  description,
  descriptionId,
  closeLabel,
  onClose,
  closeDisabled,
}: ModalHeaderProps) {
  return (
    <>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cheese/60 to-transparent"
      />
      <div className="flex items-start justify-between gap-4 px-5 pb-2 pt-5 sm:px-6 sm:pt-6">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-cheese-soft/90">
            {eyebrow}
          </p>
          <h2
            id={titleId}
            className="mt-1.5 text-[20px] font-semibold leading-tight tracking-[-0.02em] text-cream"
          >
            {title}
          </h2>
          {description ? (
            <p id={descriptionId} className="mt-1.5 text-[12.5px] leading-relaxed text-cream-dim">
              {description}
            </p>
          ) : null}
        </div>
        <IconButton
          label={closeLabel}
          icon={<X className="size-4" aria-hidden="true" />}
          onClick={onClose}
          disabled={closeDisabled}
          size="md"
          className="-mr-1 -mt-1"
        />
      </div>
    </>
  );
}
