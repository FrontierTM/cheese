import { ArrowUpRight } from "lucide-react";
import type { SessionStat } from "@/renderer/lib/stats";
import { formatBytes, formatCount, formatDuration, formatShare } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { STATS_CARD } from "./StatsUi";

interface SessionsCardProps {
  sessions: readonly SessionStat[];
  /** Total bytes of the scoped capture used for the share column. */
  totalBytes: number;
  onOpen: (session: SessionStat) => void;
}

/** Session list: click a row to open Monitor filtered to `session {id}`. */
export function SessionsCard({ sessions, totalBytes, onOpen }: SessionsCardProps) {
  return (
    <section aria-label="Sessions" className={cn(STATS_CARD, "flex flex-col overflow-hidden")}>
      <header className="border-b border-line/70 px-4 py-3">
        <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-cream">Sessions</h3>
        <p className="mt-0.5 text-[11.5px] leading-snug text-cream-faint">
          Click a session to open it in Monitor
        </p>
      </header>

      <ul className="flex max-h-[292px] min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2">
        {sessions.map((session) => {
          const topPacket = session.topPacket;
          return (
            <li key={session.sessionId} className="flex shrink-0">
              <button
                type="button"
                onClick={() => onOpen(session)}
                title={`Show Session ${session.sessionId} in Monitor`}
                className="group flex w-full min-w-0 flex-col gap-1 rounded-md px-2.5 py-2 text-left outline-none transition-colors hover:bg-white/[0.04] focus-visible:ring-2 focus-visible:ring-cheese/50"
              >
                <span className="flex w-full min-w-0 items-center gap-2">
                  <span className="shrink-0 font-mono text-[12px] font-medium text-cream">
                    Session {session.sessionId}
                  </span>
                  <span className="shrink-0 rounded-[4px] border border-line bg-surface-2/70 px-1.5 py-[2px] font-mono text-[9.5px] leading-none text-cream-dim">
                    Java {session.version}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] tabular-nums text-cream-faint">
                    {formatDuration(session.durationMs)}
                  </span>
                  <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums text-cream">
                    {formatShare(session.bytesShare)}
                  </span>
                  <ArrowUpRight
                    className="size-3.5 shrink-0 text-cream-faint opacity-0 transition-opacity group-hover:text-cheese-soft group-hover:opacity-100"
                    aria-hidden="true"
                  />
                </span>
                <span className="flex w-full min-w-0 items-center gap-x-2.5 gap-y-0.5 font-mono text-[10.5px] tabular-nums">
                  <span className="shrink-0 text-cream-dim">
                    {formatCount(session.packets)} pkts
                  </span>
                  <span className="shrink-0 text-cream-dim">{formatBytes(session.bytes)}</span>
                  <span
                    className="min-w-0 flex-1 truncate text-right text-cream-faint"
                    title={
                      topPacket
                        ? `Top packet: ${topPacket.name} ×${formatCount(topPacket.count)}`
                        : undefined
                    }
                  >
                    {topPacket
                      ? `Top: ${topPacket.name} ×${formatCount(topPacket.count)}`
                      : "No packets"}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <footer className="mt-auto border-t border-line/70 px-4 py-2 text-[10.5px] text-cream-faint">
        Shares are of the {formatBytes(totalBytes)} in this scope.
      </footer>
    </section>
  );
}
