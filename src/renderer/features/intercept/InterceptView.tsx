import { Monitor } from "lucide-react";
import { useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Switch } from "@/renderer/components/ui/forms/Switch";
import { PageHeader } from "@/renderer/components/ui/layout/PageHeader";
import { interceptSummaryLine } from "@/renderer/lib/intercept/interceptUi";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { InterceptRulesCard } from "./InterceptRulesCard";

/**
 * Intercept settings: turn interception on or off and manage the pause rules.
 * Paused and queued packets themselves appear at the top of Monitor, where they
 * can be inspected, edited as JSON, resumed, or dropped.
 */
export function InterceptView() {
  const snapshot = useAppStore((state) => state.intercept);
  const setInterceptEnabled = useAppStore((state) => state.setInterceptEnabled);
  const setMonitorView = useAppStore((state) => state.setMonitorView);
  const pushToast = useAppStore((state) => state.pushToast);
  const [toggling, setToggling] = useState(false);

  const { config, queue } = snapshot;

  const handleToggleIntercept = async (enabled: boolean) => {
    if (toggling) return;
    const heldCount = snapshot.queue.length;
    setToggling(true);
    const result = await setInterceptEnabled(enabled);
    setToggling(false);
    if (!result.ok) {
      pushToast({
        kind: "error",
        title: "Couldn't update interception",
        description: result.error.message,
      });
      return;
    }
    if (!enabled && heldCount > 0) {
      pushToast({
        kind: "info",
        title: "Intercept off",
        description: `${heldCount} held ${heldCount === 1 ? "packet was" : "packets were"} forwarded unchanged.`,
      });
      return;
    }
    pushToast({
      kind: "success",
      title: enabled ? "Intercept on" : "Intercept off",
      description: enabled
        ? "Matching packets will pause in Monitor."
        : "Packets are flowing normally again.",
    });
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-3 p-3">
        <PageHeader
          sectionLabel="Intercept settings"
          title="Intercept"
          badge={
            <span
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded border px-2 py-1 text-caption font-medium leading-none",
                config.enabled
                  ? "border-cheese/30 bg-cheese/10 text-cheese-soft"
                  : "border-line-strong bg-surface-3 text-cream-dim",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  config.enabled ? "bg-cheese" : "bg-cream-faint",
                )}
              />
              {config.enabled ? "Intercept on" : "Intercept off"}
            </span>
          }
          meta={interceptSummaryLine(snapshot)}
          description="Choose which packets pause for review. Intercepted packets appear highlighted at the top of Monitor; click one there to edit its JSON and Resume or Drop it."
          actions={
            <>
              {queue.length > 0 ? (
                <Button
                  variant="outline"
                  size="sm"
                  icon={<Monitor className="size-3.5" aria-hidden="true" />}
                  title="Open Monitor to edit the paused packet"
                  onClick={() => setMonitorView("packets")}
                >
                  Open in Monitor
                </Button>
              ) : null}
              <div className="flex h-8 items-center gap-2.5 rounded-md border border-line bg-surface-2 px-3">
                <Switch
                  checked={config.enabled}
                  label="Intercept packets"
                  disabled={toggling}
                  onChange={(enabled) => void handleToggleIntercept(enabled)}
                />
                <span
                  className={cn(
                    "text-label font-medium",
                    config.enabled ? "text-cream" : "text-cream-dim",
                  )}
                >
                  {toggling ? "Updating…" : config.enabled ? "Intercept on" : "Intercept off"}
                </span>
              </div>
            </>
          }
        />

        <InterceptRulesCard />
      </div>
    </div>
  );
}
