import { X } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";

export interface ModalHeaderProps {
  title: ReactNode;
  titleId?: string;
  description?: ReactNode;
  descriptionId?: string;
  closeLabel: string;
  onClose: () => void;
  closeDisabled?: boolean;
}

/** Standard dialog header: title, description, and close button. */
export function ModalHeader({
  title,
  titleId,
  description,
  descriptionId,
  closeLabel,
  onClose,
  closeDisabled,
}: ModalHeaderProps) {
  return (
    <div className="flex items-start justify-between gap-4 px-5 pb-2 pt-5 sm:px-6 sm:pt-6">
      <div className="min-w-0">
        <h2 id={titleId} className="text-page font-semibold text-cream">
          {title}
        </h2>
        {description ? (
          <p
            id={descriptionId}
            className="mt-1.5 max-w-[560px] font-minecraft text-body leading-relaxed text-cream-dim"
          >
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
  );
}
