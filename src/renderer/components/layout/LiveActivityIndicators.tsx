import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { activeMcpCall, botStatePresentation } from "@/renderer/lib/activity/activityUi";
import { formatCount } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";

const CHIP =
  "app-titlebar-action hidden h-6 max-w-[240px] shrink-0 items-center gap-1.5 rounded-md border border-transparent px-1.5 text-caption outline-none transition-colors hover:border-line hover:bg-white/[0.04] focus-visible:ring-2 focus-visible:ring-cheese/60 sm:inline-flex";

/** Clickable title-bar indicators that surface live MCP and bot activity on every screen. */
export function LiveActivityIndicators() {
  const bootStatus = useAppStore((state) => state.bootStatus);
  const mcpStatus = useAppStore((state) => state.mcpStatus);
  const mcpUsage = useAppStore((state) => state.mcpUsage);
  const bots = useAppStore((state) => state.bots);
  const setView = useAppStore((state) => state.setView);
  const setMonitorView = useAppStore((state) => state.setMonitorView);

  if (bootStatus !== "ready") return null;

  const openSettings = () => {
    setView("monitor");
    setMonitorView("settings");
  };

  const mcpRunning = mcpStatus.status === "listening";
  const mcpError = mcpStatus.status === "error";
  const showMcp = mcpRunning || mcpError;
  const activeCall = activeMcpCall(mcpUsage);
  const showBots = bots.total > 0;
  const botsError = bots.bots.some((bot) => bot.state === "error");
  const botsDot =
    bots.ready > 0
      ? "bg-mint"
      : bots.active > 0
        ? "bg-amber-400"
        : botsError
          ? "bg-rose-400"
          : "bg-cream-faint";
  const botsText =
    bots.ready > 0
      ? "text-mint"
      : bots.active > 0
        ? "text-amber-200"
        : botsError
          ? "text-rose-300"
          : "text-cream-dim";

  if (!showMcp && !showBots) return null;

  return (
    <>
      {showMcp ? (
        <button
          type="button"
          onClick={openSettings}
          aria-label="Open MCP settings and live usage"
          title={
            mcpRunning
              ? `MCP server listening — ${formatCount(mcpUsage.calls)} calls and ${formatCount(
                  mcpUsage.requests,
                )} requests. Click to open live usage.`
              : `MCP server error${mcpStatus.lastError ? `: ${mcpStatus.lastError}` : ""}. Click to open settings.`
          }
          className={CHIP}
        >
          {mcpRunning && activeCall ? (
            <>
              <Spinner className="size-3 text-mint" />
              <span className="shrink-0 font-medium text-mint">MCP</span>
              <span className="text-cream-faint" aria-hidden="true">
                ·
              </span>
              <span className="min-w-0 truncate font-mono text-cheese-soft">{activeCall.name}</span>
              {mcpUsage.activeCalls > 1 ? (
                <span className="shrink-0 font-mono tabular-nums text-cream-faint">
                  +{formatCount(mcpUsage.activeCalls - 1)}
                </span>
              ) : null}
            </>
          ) : mcpRunning ? (
            <>
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-mint" />
              <span className="shrink-0 font-medium text-cream-dim">MCP</span>
              {mcpUsage.calls > 0 ? (
                <span
                  className="shrink-0 font-mono tabular-nums text-cream-faint"
                  title={`${formatCount(mcpUsage.calls)} calls`}
                >
                  {formatCount(mcpUsage.calls)}
                </span>
              ) : null}
            </>
          ) : (
            <>
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-rose-400" />
              <span className="shrink-0 font-medium text-rose-300">MCP error</span>
            </>
          )}
        </button>
      ) : null}

      {showBots ? (
        <button
          type="button"
          onClick={openSettings}
          aria-label="Open bot activity"
          title={`Bots: ${bots.bots
            .map(
              (bot) =>
                `${bot.id} ${bot.username} (${botStatePresentation(bot.state).label.toLowerCase()})`,
            )
            .join(", ")}. Click to open live bot activity.`}
          className={CHIP}
        >
          <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", botsDot)} />
          <span className={cn("shrink-0 font-medium", botsText)}>Bots</span>
          <span className="shrink-0 font-mono tabular-nums text-cream-faint">
            {formatCount(bots.active > 0 ? bots.active : bots.total)}
          </span>
        </button>
      ) : null}
    </>
  );
}
