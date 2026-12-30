import { MonitorPlay } from "lucide-react";
import { useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { PanelHeader } from "@/renderer/components/ui/layout/Card";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";

/** Settings card that opens the separate live-rendering window. */
export function LiveViewCard() {
  const bots = useAppStore((state) => state.bots);
  const proxy = useAppStore((state) => state.proxy);
  const openLiveView = useAppStore((state) => state.openLiveView);
  const [pending, setPending] = useState(false);

  const activeBot = bots.bots.find(
    (bot) => bot.state === "ready" || bot.state === "connecting" || bot.state === "spawning",
  );
  const sessionLive = proxy.sessionActive;
  const ready = activeBot?.state === "ready" || sessionLive;
  const sourceLabel = activeBot
    ? `Bot · ${activeBot.username}`
    : sessionLive
      ? proxy.account?.username
        ? `Session · ${proxy.account.username}`
        : "Proxied session"
      : "No active session";

  const handleOpen = async () => {
    if (pending) return;
    setPending(true);
    try {
      await openLiveView();
    } finally {
      setPending(false);
    }
  };

  return (
    <section aria-label="Live view" className={cn(STATS_CARD, "flex min-w-0 flex-col")}>
      <PanelHeader
        title="Live view"
        badge={
          <span
            className={cn(
              "inline-flex items-center gap-1.5 text-caption font-medium",
              ready ? "text-mint" : activeBot ? "text-amber-200" : "text-cream-faint",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 rounded-full",
                ready ? "bg-mint" : activeBot ? "bg-amber-400" : "bg-cream-faint",
              )}
            />
            {sourceLabel}
          </span>
        }
        description="Open a separate window that keeps rendering the active Mineflayer bot or proxied session — the same packet-derived world and HUD as screenshots, refreshed live."
      />
      <div className="flex flex-wrap items-start gap-3 p-4">
        <Button
          variant="primary"
          size="sm"
          icon={<MonitorPlay className="size-4" aria-hidden="true" />}
          loading={pending}
          onClick={() => void handleOpen()}
        >
          Open live view
        </Button>
        <p className="min-w-0 flex-1 font-minecraft text-label leading-snug text-cream-faint">
          Configure FPS, resolution, view distance, field of view, JPEG quality, nametags, and HUD
          overlays in the live window. It follows whichever session is active and saves its settings
          automatically.
        </p>
      </div>
    </section>
  );
}
