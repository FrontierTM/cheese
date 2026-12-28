import type { BotActivityEntry, BotInfo } from "@shared/contracts/bots";
import { PanelHeader } from "@/renderer/components/ui/layout/Card";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { botActivityKindLabel, botStatePresentation } from "@/renderer/lib/activity/activityUi";
import { useNow } from "@/renderer/lib/hooks/useNow";
import { formatClock, formatEndpoint, formatRelativeTime } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";

function formatPosition(bot: BotInfo): string | null {
  if (!bot.position) return null;
  const { x, y, z } = bot.position;
  return `${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}`;
}

function BotRow({ bot, now }: { bot: BotInfo; now: number }) {
  const state = botStatePresentation(bot.state);
  const position = formatPosition(bot);
  return (
    <li className="px-4 py-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", state.dot)} />
        <span className={cn("shrink-0 text-caption font-medium", state.text)}>{state.label}</span>
        <span className="min-w-0 truncate font-mono text-label font-medium text-cream">
          {bot.username}
        </span>
        {bot.label ? (
          <span className="min-w-0 truncate text-caption text-cream-dim">{bot.label}</span>
        ) : null}
        <span className="ml-auto shrink-0 font-mono text-caption text-cream-faint">{bot.id}</span>
      </div>

      <p className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-caption text-cream-dim">
        <span className="truncate">{formatEndpoint(bot.host, bot.port)}</span>
        <span aria-hidden="true">·</span>
        <span>Java {bot.version ?? bot.requestedVersion}</span>
        {bot.state === "ready" && bot.health !== null ? (
          <>
            <span aria-hidden="true">·</span>
            <span>HP {Math.round(bot.health)}</span>
          </>
        ) : null}
        {bot.state === "ready" && bot.food !== null ? (
          <>
            <span aria-hidden="true">·</span>
            <span>Food {Math.round(bot.food)}</span>
          </>
        ) : null}
        {position ? (
          <>
            <span aria-hidden="true">·</span>
            <span>{position}</span>
          </>
        ) : null}
      </p>

      <p className="mt-0.5 text-caption text-cream-faint">
        Last activity{" "}
        <span title={formatClock(bot.lastActivityAt)}>
          {formatRelativeTime(bot.lastActivityAt, now)}
        </span>
      </p>

      {bot.authPrompt ? (
        <p className="mt-1.5 rounded-md border border-amber-400/30 bg-amber-400/[0.06] px-2 py-1.5 text-caption leading-snug text-amber-200">
          Microsoft sign-in waiting: code{" "}
          <span className="font-mono font-medium">{bot.authPrompt.userCode}</span> at{" "}
          <span className="break-all font-mono">{bot.authPrompt.verificationUri}</span>
        </p>
      ) : null}

      {bot.error ? (
        <p className="mt-1.5 truncate text-caption leading-snug text-rose-300" title={bot.error}>
          {bot.error}
        </p>
      ) : null}
    </li>
  );
}

function BotActivityRow({ entry, now }: { entry: BotActivityEntry; now: number }) {
  return (
    <li className="flex items-start gap-2.5 px-4 py-2">
      <span
        aria-hidden="true"
        className={cn(
          "mt-1.5 size-1.5 shrink-0 rounded-full",
          entry.status === "error" ? "bg-rose-400" : "bg-mint",
        )}
      />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="min-w-0 truncate font-mono text-caption text-cheese-soft">
            {entry.username || entry.botId || "Cheese"}
          </span>
          <span className="text-caption text-cream-faint">{botActivityKindLabel(entry.kind)}</span>
          <span
            className="ml-auto shrink-0 font-mono text-caption tabular-nums text-cream-faint"
            title={formatClock(entry.timestamp)}
          >
            {formatRelativeTime(entry.timestamp, now)}
          </span>
        </span>
        <span
          className={cn(
            "mt-0.5 block break-words text-label leading-snug",
            entry.status === "error" ? "text-rose-300" : "text-cream-dim",
          )}
        >
          {entry.message}
        </span>
      </span>
    </li>
  );
}

/** Live Mineflayer bot status, vitals, position, and recent bot actions. */
export function BotActivityCard() {
  const bots = useAppStore((state) => state.bots);
  const now = useNow();
  const hasContent = bots.bots.length > 0 || bots.recentActivity.length > 0;

  return (
    <section aria-label="Bot activity" className={cn(STATS_CARD, "flex min-w-0 flex-col")}>
      <PanelHeader
        title="Bots"
        badge={
          <span
            className={cn(
              "inline-flex items-center gap-1.5 text-caption font-medium",
              bots.ready > 0
                ? "text-mint"
                : bots.active > 0
                  ? "text-amber-200"
                  : "text-cream-faint",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 rounded-full",
                bots.ready > 0 ? "bg-mint" : bots.active > 0 ? "bg-amber-400" : "bg-cream-faint",
              )}
            />
            {bots.ready > 0
              ? `${bots.ready} ready`
              : bots.active > 0
                ? `${bots.active} connecting`
                : "No active bots"}
          </span>
        }
        description="One Mineflayer bot per Cheese window, launched through MCP with live connection state, vitals, position, and recent actions."
      />

      {!hasContent ? (
        <div className="flex flex-col items-center justify-center px-6 py-8 text-center">
          <p className="font-minecraft text-body leading-relaxed text-cream-dim">
            No bots launched yet.
          </p>
          <p className="mt-1 max-w-[420px] font-minecraft text-label leading-relaxed text-cream-faint">
            Call launch_bot from an MCP client and the bot's live connection, health, position, and
            actions will appear here.
          </p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {bots.bots.length > 0 ? (
            <ul aria-label="Bots" className="divide-y divide-line">
              {bots.bots.map((bot) => (
                <BotRow key={bot.id} bot={bot} now={now} />
              ))}
            </ul>
          ) : null}

          {bots.recentActivity.length > 0 ? (
            <div
              className={cn(
                "flex min-h-0 flex-1 flex-col",
                bots.bots.length > 0 && "border-t border-line",
              )}
            >
              <div className="flex items-center justify-between gap-2 px-4 pb-1 pt-3">
                <h4 className="text-label font-medium text-cream-dim">Recent actions</h4>
                <span className="font-mono text-caption tabular-nums text-cream-faint">
                  {bots.recentActivity.length} shown
                </span>
              </div>
              <ul
                aria-label="Recent bot actions"
                className="max-h-[220px] divide-y divide-line/70 overflow-y-auto border-t border-line"
              >
                {bots.recentActivity.map((entry) => (
                  <BotActivityRow key={entry.id} entry={entry} now={now} />
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
