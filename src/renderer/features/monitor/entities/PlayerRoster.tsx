import { Check, CircleAlert, Copy, UserRound } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { PlayerFullSkin } from "@/renderer/components/ui/identity/PlayerFullSkin";
import { PlayerHeadIcon } from "@/renderer/components/ui/identity/PlayerHeadIcon";
import { Modal } from "@/renderer/components/ui/overlays/Modal";
import { ModalHeader } from "@/renderer/components/ui/overlays/ModalHeader";
import { useCopyFeedback } from "@/renderer/lib/hooks/useCopyFeedback";
import type { PlayerSkinStat } from "@/renderer/lib/stats";
import { formatClock, formatCount, formatDateTime } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";

const PREVIEW_LIMIT = 5;

function playerName(player: PlayerSkinStat): string {
  return player.name?.trim() || "Unknown player";
}

function skinHash(url: string | undefined): string | null {
  if (!url) return null;
  const segment = url.split("/").filter(Boolean).at(-1);
  return segment || url;
}

function formatSeen(player: PlayerSkinStat): string {
  if (player.firstSeenTimestamp === player.lastSeenTimestamp) {
    return formatDateTime(player.firstSeenTimestamp);
  }
  return `${formatDateTime(player.firstSeenTimestamp)} → ${formatDateTime(player.lastSeenTimestamp)}`;
}

function formatSessions(player: PlayerSkinStat): string {
  if (player.sessions.length === 0) return "None";
  return player.sessions.map((id) => `Session ${id}`).join(", ");
}

export interface PlayerRosterTriggerProps {
  players: readonly PlayerSkinStat[];
  onOpen: () => void;
  children: ReactNode;
}

/**
 * Compact Player row control: shows a stacked group of up to five captured
 * heads. Hovering spreads the stack apart with a staggered transition so every
 * head is fully visible; clicking opens the full player roster modal.
 */
export function PlayerRosterTrigger({ players, onOpen, children }: PlayerRosterTriggerProps) {
  const preview = players.slice(0, PREVIEW_LIMIT);
  const remaining = players.length - preview.length;

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`View all ${formatCount(players.length)} captured ${players.length === 1 ? "player" : "players"}`}
      className="group -m-1 flex min-w-0 items-center gap-2.5 rounded-lg p-1 text-left outline-none transition-colors hover:bg-white/[0.035] focus-visible:ring-2 focus-visible:ring-cheese/50"
    >
      <span className="flex shrink-0 items-center pl-0.5">
        {preview.map((player, index) => (
          <span
            key={player.uuid}
            style={index > 0 ? { transitionDelay: `${index * 24}ms` } : undefined}
            className={cn(
              "relative inline-flex rounded-md shadow-[0_0_0_2px_var(--color-surface)] transition-[margin-left,transform] duration-200 ease-out group-hover:-translate-y-0.5",
              index > 0 && "-ml-2 group-hover:ml-1",
            )}
          >
            <PlayerHeadIcon skin={player} size={24} />
          </span>
        ))}
        {remaining > 0 ? (
          <span
            style={preview.length > 0 ? { transitionDelay: `${preview.length * 24}ms` } : undefined}
            className={cn(
              "relative z-10 inline-flex h-6 min-w-6 items-center justify-center rounded-md border border-line bg-surface-2 px-1.5 font-mono text-[10px] font-medium tabular-nums text-cream-dim shadow-[0_0_0_2px_var(--color-surface)] transition-[margin-left,transform] duration-200 ease-out group-hover:-translate-y-0.5",
              preview.length > 0 && "-ml-1.5 group-hover:ml-1",
            )}
          >
            +{formatCount(remaining)}
          </span>
        ) : null}
      </span>
      {children}
    </button>
  );
}

export interface PlayerRosterModalProps {
  open: boolean;
  onClose: () => void;
  players: readonly PlayerSkinStat[];
}

/** Full captured-player roster with a hover-driven details page, like a book index. */
export function PlayerRosterModal({ open, onClose, players }: PlayerRosterModalProps) {
  const [selectedUuid, setSelectedUuid] = useState<string | null>(null);
  const [hoveredUuid, setHoveredUuid] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setHoveredUuid(null);
      setSelectedUuid(null);
      return;
    }
    setSelectedUuid((current) => {
      if (current && players.some((player) => player.uuid === current)) return current;
      return players[0]?.uuid ?? null;
    });
  }, [open, players]);

  const activeUuid = hoveredUuid ?? selectedUuid ?? players[0]?.uuid ?? null;
  const activePlayer = players.find((player) => player.uuid === activeUuid) ?? players[0] ?? null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="player-roster-title"
      describedBy="player-roster-description"
      className="max-w-[840px]"
    >
      <ModalHeader
        eyebrow="Entities · Players"
        title="Captured players"
        titleId="player-roster-title"
        description={`${formatCount(players.length)} player ${players.length === 1 ? "profile" : "profiles"} received from player-info / spawn packets. Hover a row to inspect all captured data.`}
        descriptionId="player-roster-description"
        closeLabel="Close captured players"
        onClose={onClose}
      />

      <div className="grid h-[min(66vh,600px)] min-h-0 gap-4 overflow-hidden px-5 pb-5 sm:px-6 sm:pb-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
        <div className="min-h-0 overflow-y-auto pr-1">
          <ul className="space-y-1.5" aria-label="Captured players">
            {players.map((player) => {
              const active = player.uuid === activeUuid;
              return (
                <li key={player.uuid}>
                  <button
                    type="button"
                    onClick={() => setSelectedUuid(player.uuid)}
                    onMouseEnter={() => setHoveredUuid(player.uuid)}
                    onMouseLeave={() =>
                      setHoveredUuid((current) => (current === player.uuid ? null : current))
                    }
                    onFocus={() => setHoveredUuid(player.uuid)}
                    onBlur={() =>
                      setHoveredUuid((current) => (current === player.uuid ? null : current))
                    }
                    className={cn(
                      "flex w-full items-center gap-3 rounded-xl border px-2.5 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cheese/50",
                      active
                        ? "border-cheese/40 bg-surface-3/90"
                        : "border-line/70 bg-surface-2/35 hover:border-line-strong hover:bg-surface-2/65",
                    )}
                  >
                    <PlayerHeadIcon skin={player} size={32} />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-cream">
                      {playerName(player)}
                    </span>
                    <span
                      className="group/ping relative inline-flex shrink-0 items-center"
                      title={
                        player.ping !== undefined
                          ? `${formatCount(player.ping)} ms`
                          : "Ping not captured"
                      }
                    >
                      <PingBars ping={player.ping} />
                      <span className="pointer-events-none absolute -top-7 right-0 z-10 hidden whitespace-nowrap rounded-md border border-line-strong bg-ink-deep px-1.5 py-0.5 font-mono text-[10px] text-cream shadow-pop group-hover/ping:block">
                        {player.ping !== undefined
                          ? `${formatCount(player.ping)} ms`
                          : "Ping not captured"}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="min-h-0 overflow-y-auto rounded-xl border border-line/70 bg-surface-2/30">
          {activePlayer ? (
            <PlayerDetailCard player={activePlayer} pinned={!hoveredUuid} />
          ) : (
            <div className="flex h-full min-h-[220px] flex-col items-center justify-center px-4 text-center text-cream-faint">
              <UserRound className="size-6" aria-hidden="true" />
              <p className="mt-2 text-[12px]">No captured players in this scope.</p>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** Five-bar Minecraft-style connection indicator. */
function PingBars({ ping }: { ping: number | undefined }) {
  const level =
    ping === undefined
      ? 0
      : ping <= 150
        ? 5
        : ping <= 300
          ? 4
          : ping <= 600
            ? 3
            : ping <= 1000
              ? 2
              : 1;
  const tone =
    ping === undefined
      ? "text-cream-faint"
      : ping <= 150
        ? "text-mint"
        : ping <= 400
          ? "text-amber-300"
          : "text-rose-400";
  const heights = [4, 6, 8, 10, 12];
  return (
    <span
      role="img"
      aria-label={ping !== undefined ? `Ping ${formatCount(ping)} ms` : "Ping not captured"}
      className="inline-flex h-3 items-end gap-[2px]"
    >
      {heights.map((height, index) => (
        <span
          key={height}
          style={{ height }}
          className={cn(
            "w-[2.5px] rounded-[1px] transition-colors",
            index < level ? cn("bg-current", tone) : "bg-line-strong/70",
          )}
        />
      ))}
    </span>
  );
}

function PlayerDetailCard({ player, pinned }: { player: PlayerSkinStat; pinned: boolean }) {
  const hash = skinHash(player.skinUrl);
  return (
    <div className="flex h-full flex-col p-4">
      <div className="flex items-start gap-3">
        <PlayerFullSkin skin={player} />
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-cheese-soft/90">
            {pinned ? "Selected player" : "Hovered player"}
          </p>
          <h3 className="mt-1 truncate text-[17px] font-semibold leading-tight tracking-[-0.015em] text-cream">
            {playerName(player)}
          </h3>
          <p className="mt-1 flex flex-wrap items-center gap-1.5">
            {player.skinUrl ? (
              <span className="rounded-full border border-mint/25 bg-mint/[0.08] px-2 py-0.5 font-mono text-[9.5px] text-mint">
                {player.slim ? "Slim skin" : "Classic skin"}
              </span>
            ) : (
              <span className="rounded-full border border-line bg-surface-2 px-2 py-0.5 font-mono text-[9.5px] text-cream-faint">
                No skin received
              </span>
            )}
            {player.capeUrl ? (
              <span className="rounded-full border border-line bg-surface-2 px-2 py-0.5 font-mono text-[9.5px] text-cream-dim">
                Cape
              </span>
            ) : null}
          </p>
        </div>
      </div>

      <dl className="mt-4 space-y-2 border-t border-line/60 pt-3">
        <DetailRow label="UUID" value={player.uuid} mono selectable copyValue={player.uuid} />
        <DetailRow
          label="Skin hash"
          value={hash ?? "—"}
          mono={Boolean(hash)}
          copyValue={hash ?? undefined}
        />
        <DetailRow
          label="Skin URL"
          value={player.skinUrl ?? "—"}
          mono={Boolean(player.skinUrl)}
          title={player.skinUrl}
          copyValue={player.skinUrl}
        />
        <DetailRow
          label="Cape"
          value={player.capeUrl ?? "None captured"}
          mono={Boolean(player.capeUrl)}
          title={player.capeUrl}
          copyValue={player.capeUrl}
        />
        <DetailRow label="Game mode" value={player.gamemode ?? "Not captured"} />
        <DetailRow
          label="Latency"
          value={player.ping !== undefined ? `${formatCount(player.ping)} ms` : "Not captured"}
          mono={player.ping !== undefined}
        />
        <DetailRow label="Sessions" value={formatSessions(player)} />
        <DetailRow
          label="Java versions"
          value={player.versions.length > 0 ? player.versions.join(", ") : "—"}
          mono
        />
        <DetailRow label="Player info packets" value={formatCount(player.updates)} mono />
        <DetailRow label="First seen" value={formatDue(player.firstSeenTimestamp)} mono />
        <DetailRow label="Last seen" value={formatDue(player.lastSeenTimestamp)} mono />
        {player.firstSeenTimestamp !== player.lastSeenTimestamp ? (
          <DetailRow label="Seen window" value={formatSeen(player)} mono />
        ) : null}
      </dl>
    </div>
  );
}

function formatDue(timestamp: number): string {
  const clock = formatClock(timestamp);
  return Number.isFinite(timestamp) ? `${formatDateTime(timestamp)} (${clock})` : "Unknown";
}

function CopyValueButton({ label, value }: { label: string; value: string }) {
  const { copyState, copy } = useCopyFeedback(1500);
  const stateLabel =
    copyState === "copied" ? "Copied" : copyState === "failed" ? "Copy failed" : `Copy ${label}`;
  return (
    <button
      type="button"
      aria-label={stateLabel}
      title={stateLabel}
      onClick={(event) => {
        event.stopPropagation();
        void copy(value);
      }}
      className="inline-flex size-5 shrink-0 items-center justify-center rounded-md text-cream-faint outline-none transition-colors hover:bg-white/[0.07] hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50"
    >
      {copyState === "copied" ? (
        <Check className="size-3 text-mint" aria-hidden="true" />
      ) : copyState === "failed" ? (
        <CircleAlert className="size-3 text-rose-300" aria-hidden="true" />
      ) : (
        <Copy className="size-3" aria-hidden="true" />
      )}
    </button>
  );
}

function DetailRow({
  label,
  value,
  mono = false,
  selectable = false,
  title,
  copyValue,
}: {
  label: string;
  value: string;
  mono?: boolean;
  selectable?: boolean;
  title?: string;
  copyValue?: string;
}) {
  const valueClass = cn(
    "text-cream-dim",
    mono && "font-mono text-[10.5px]",
    selectable && "select-all",
  );
  return (
    <div className="grid grid-cols-[104px_minmax(0,1fr)] items-center gap-2 text-[11px] leading-snug">
      <dt className="text-cream-faint">{label}</dt>
      {copyValue ? (
        <dd className="flex min-w-0 items-center gap-1">
          <span className={cn("min-w-0 flex-1 truncate", valueClass)} title={title ?? value}>
            {value}
          </span>
          <CopyValueButton label={label} value={copyValue} />
        </dd>
      ) : (
        <dd className={cn("min-w-0 break-words", valueClass)} title={title ?? value}>
          {value}
        </dd>
      )}
    </div>
  );
}
