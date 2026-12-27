import { Check, Copy, ExternalLink, RotateCcw, TriangleAlert } from "lucide-react";
import { CheeseMark } from "@/branding";
import { Button, LinkButton } from "@/renderer/components/ui/actions/Button";
import { useCopyFeedback } from "@/renderer/lib/hooks/useCopyFeedback";
import { formatErrorReport } from "@/renderer/lib/platform/errors";
import { ISSUES_URL } from "@/renderer/lib/platform/links";
import { useAppStore } from "@/renderer/store/appStore";

export function BootErrorScreen() {
  const error = useAppStore((state) => state.bootError);
  const bootstrap = useAppStore((state) => state.bootstrap);
  const openExternal = useAppStore((state) => state.openExternal);
  const { copyState, copy } = useCopyFeedback(2000);

  if (!error) return null;
  const details = formatErrorReport(error);

  const handleCopy = async () => {
    await copy(details);
  };

  return (
    <div className="flex h-full items-center justify-center overflow-y-auto p-5 sm:p-8">
      <div
        role="alert"
        className="w-full max-w-[540px] rounded-xl border border-line-strong bg-surface p-5 shadow-pop sm:p-6"
      >
        <div className="flex items-center gap-3">
          <CheeseMark size={28} title="Cheese" />
          <h1 className="text-page font-semibold text-cream">Couldn't open the workbench</h1>
        </div>

        <div className="mt-5 flex items-start gap-3 rounded-md border border-amber-400/30 bg-amber-400/[0.05] p-4">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-300" aria-hidden="true" />
          <div className="min-w-0 space-y-1.5">
            <p className="text-body font-medium text-cream">{error.title}</p>
            <p className="break-words text-label leading-relaxed text-cream-dim">{error.message}</p>
            {error.hint ? (
              <p className="text-label leading-relaxed text-amber-100/85">{error.hint}</p>
            ) : null}
          </div>
        </div>

        {error.context ? (
          <pre className="mt-3 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-ink-deep p-3 font-mono text-caption leading-relaxed text-cream-faint">
            {error.context}
          </pre>
        ) : null}

        <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <LinkButton
            icon={<ExternalLink className="size-3.5" aria-hidden="true" />}
            onClick={() => void openExternal(ISSUES_URL)}
          >
            Report on GitHub Issues
          </LinkButton>

          <div className="flex items-center justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => void handleCopy()}
              icon={
                copyState === "copied" ? (
                  <Check className="size-4 text-mint" aria-hidden="true" />
                ) : (
                  <Copy className="size-4" aria-hidden="true" />
                )
              }
            >
              <span aria-live="polite">
                {copyState === "copied"
                  ? "Copied"
                  : copyState === "failed"
                    ? "Copy failed"
                    : "Copy details"}
              </span>
            </Button>
            <Button
              variant="primary"
              icon={<RotateCcw className="size-4" aria-hidden="true" />}
              onClick={() => void bootstrap()}
              className="min-w-[112px]"
            >
              Try again
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
