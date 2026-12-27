import type { AppError } from "@shared/contracts/models";
import { Check, CircleHelp, Copy, ExternalLink, TriangleAlert, X } from "lucide-react";
import { useEffect, useMemo } from "react";
import { Button, LinkButton } from "@/renderer/components/ui/actions/Button";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { Label } from "@/renderer/components/ui/forms/Label";
import { Textarea } from "@/renderer/components/ui/forms/Textarea";
import { Modal } from "@/renderer/components/ui/overlays/Modal";
import { useCopyFeedback } from "@/renderer/lib/hooks/useCopyFeedback";
import { formatErrorReport } from "@/renderer/lib/platform/errors";
import { ISSUES_URL } from "@/renderer/lib/platform/links";
import { useAppStore } from "@/renderer/store/appStore";

export function ErrorModalHost() {
  const current = useAppStore((state) => state.errorDialog.current);
  const queueLength = useAppStore((state) => state.errorDialog.queue.length);
  const dismissError = useAppStore((state) => state.dismissError);

  return (
    <Modal
      open={current !== null}
      onClose={dismissError}
      labelledBy="error-dialog-title"
      describedBy="error-dialog-desc"
      layer="top"
      className="max-w-[540px]"
    >
      {current ? (
        <ErrorDialogContent error={current} queueLength={queueLength} onClose={dismissError} />
      ) : null}
    </Modal>
  );
}

function ErrorDialogContent({
  error,
  queueLength,
  onClose,
}: {
  error: AppError;
  queueLength: number;
  onClose: () => void;
}) {
  const openExternal = useAppStore((state) => state.openExternal);
  const details = useMemo(() => formatErrorReport(error), [error]);
  const { copyState, copy, reset } = useCopyFeedback(2000);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset copy feedback when a new error is shown
  useEffect(() => {
    reset();
  }, [error, reset]);

  const handleCopy = async () => {
    await copy(details);
  };

  return (
    <div className="relative overflow-hidden rounded-2xl">
      <div className="p-5 sm:p-6">
        <div className="flex items-start gap-4">
          <span
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl border border-amber-400/25 bg-amber-400/[0.08] text-amber-300"
            aria-hidden="true"
          >
            <TriangleAlert className="size-[22px]" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="error-dialog-title"
                className="text-[20px] font-semibold leading-tight tracking-[-0.02em] text-cream"
              >
                Error!
              </h2>
              <span className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-cream-faint">
                {error.code}
              </span>
            </div>
            <p className="mt-1 text-[13.5px] font-medium text-cream/90">{error.title}</p>
          </div>
          <IconButton
            label="Close error dialog"
            icon={<X className="size-4" aria-hidden="true" />}
            onClick={onClose}
            size="md"
            className="-mr-1 -mt-1"
          />
        </div>

        <div
          id="error-dialog-desc"
          className="mt-4 space-y-3 text-[13px] leading-relaxed text-cream-dim"
        >
          <p className="break-words text-cream/90">{error.message}</p>
          {error.hint ? (
            <div className="flex items-start gap-2.5 rounded-md border border-amber-400/20 bg-amber-400/[0.055] px-3 py-2.5 text-[12.5px] leading-relaxed text-amber-100/90">
              <CircleHelp className="mt-0.5 size-3.5 shrink-0 text-amber-300" aria-hidden="true" />
              <span>{error.hint}</span>
            </div>
          ) : null}
          <p className="text-[12.5px] leading-relaxed text-cream-faint">
            Something went wrong. Copy the details below if you would like to report it — they help
            us track down the cause quickly.
          </p>
        </div>

        <Label htmlFor="error-details" className="sr-only">
          Error details
        </Label>
        <Textarea
          id="error-details"
          readOnly
          value={details}
          rows={7}
          spellCheck={false}
          onFocus={(event) => event.currentTarget.select()}
          className="mt-3.5 resize-none bg-ink-deep/80 p-3 font-mono text-[11.5px] leading-relaxed text-cream-dim selection:bg-cheese/30 focus:border-line-strong focus:bg-ink-deep/80 focus:ring-0"
        />

        <div className="mt-4 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <LinkButton
            icon={<ExternalLink className="size-3.5" aria-hidden="true" />}
            onClick={() => void openExternal(ISSUES_URL)}
          >
            Report on GitHub Issues
          </LinkButton>

          <div className="flex items-center justify-end gap-2">
            <Button variant="outline" onClick={onClose} className="min-w-[96px]">
              Close
            </Button>
            <Button
              variant="primary"
              onClick={() => void handleCopy()}
              icon={
                copyState === "copied" ? (
                  <Check className="size-4" aria-hidden="true" />
                ) : (
                  <Copy className="size-4" aria-hidden="true" />
                )
              }
              className="min-w-[118px]"
            >
              <span aria-live="polite">
                {copyState === "copied"
                  ? "Copied!"
                  : copyState === "failed"
                    ? "Copy failed"
                    : "Copy"}
              </span>
            </Button>
          </div>
        </div>

        {queueLength > 0 ? (
          <p className="mt-3 text-right text-[11px] text-cream-faint" aria-live="polite">
            {queueLength} more {queueLength === 1 ? "error is" : "errors are"} waiting.
          </p>
        ) : null}
      </div>
    </div>
  );
}
