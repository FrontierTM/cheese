import {
  type BossBarColorName,
  type BossBarRenderScene,
  type ChatRenderScene,
  type DialogRenderScene,
  type DisconnectRenderScene,
  type MenuRenderScene,
  type MenuSlotRender,
  type MinecraftTextRun,
  type PacketRenderScene,
  parseLegacyRuns,
  runsToPlainText,
  type ScoreboardRenderScene,
  type ServerListRenderScene,
  type TabListRenderScene,
  type TeamRenderScene,
  type TextRenderScene,
  type TitleRenderScene,
  type UnsupportedRenderScene,
} from "@shared/minecraft";
import type { CSSProperties } from "react";
import { cn } from "@/renderer/lib/ui/cn";
import { ChunkScene } from "./ChunkScene";
import { EntityScene } from "./EntityScene";
import { MapScene } from "./MapScene";
import { MinecraftText } from "./MinecraftText";

const BOSS_COLORS: Record<BossBarColorName, string> = {
  pink: "#FF7FFF",
  blue: "#4A7DFF",
  red: "#FF4444",
  green: "#55FF55",
  yellow: "#FFFF55",
  purple: "#B455FF",
  white: "#FFFFFF",
};

const HOTBAR_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
const PING_BAR_HEIGHTS = [34, 50, 66, 82, 100] as const;

/** Pair entries with deterministic keys so duplicate labels/names never collide. */
function uniqueKeyed<T>(
  items: readonly T[],
  describe: (item: T) => string,
): Array<{ key: string; item: T }> {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = describe(item) || "item";
    const occurrence = (seen.get(base) ?? 0) + 1;
    seen.set(base, occurrence);
    return { key: occurrence === 1 ? base : `${base}#${occurrence}`, item };
  });
}

function pingColor(ping: number | null): string {
  if (ping === null) return "#AAAAAA";
  if (ping < 80) return "#55FF55";
  if (ping < 180) return "#FFFF55";
  return "#FF5555";
}

function avatarColor(name: string): string {
  const palette = ["#7FB8FF", "#F3B562", "#7DDC9A", "#E88BB5", "#C39BFF", "#69D4D4"];
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return palette[hash % palette.length]!;
}

function mapDefaultWhiteToDark(runs: readonly MinecraftTextRun[]): MinecraftTextRun[] {
  return runs.map((run) =>
    run.style.color.toUpperCase() === "#FFFFFF"
      ? { ...run, style: { ...run.style, color: "#404040" } }
      : run,
  );
}

/** A clean, blocky Minecraft-like world backdrop for the preview stage. */
function PreviewBackdrop() {
  return (
    <div aria-hidden="true" className="absolute inset-0 overflow-hidden">
      <div className="packet-render-world" />
      <div
        className="absolute right-[9%] top-[9%] bg-[#fff3a8]/85"
        style={{
          width: "6.5%",
          aspectRatio: "1 / 1",
          boxShadow: "0 0 32px rgb(255 243 168 / 0.55)",
        }}
      />
      <div className="absolute left-[8%] top-[13%] h-[6%] w-[20%] bg-white/65" />
      <div className="absolute left-[12%] top-[18%] h-[5%] w-[13%] bg-white/55" />
      <div className="absolute right-[28%] top-[19%] h-[5%] w-[16%] bg-white/60" />
      <div className="absolute right-[22%] top-[15%] h-[5%] w-[9%] bg-white/50" />
      <div className="absolute bottom-[38%] left-0 h-[13%] w-[34%] bg-[#3d6b3c]/55" />
      <div className="absolute bottom-[36%] left-[20%] h-[16%] w-[22%] bg-[#2f5b32]/50" />
      <div className="absolute bottom-[38%] right-0 h-[12%] w-[30%] bg-[#3d6b3c]/50" />
      <div
        className="absolute inset-x-0 bottom-0 h-[44%]"
        style={{
          background:
            "linear-gradient(180deg, rgb(120 175 75 / 0.72) 0%, rgb(74 117 48 / 0.86) 12%, rgb(82 60 38 / 0.92) 100%)",
        }}
      />
      <div
        className="absolute inset-x-0 bottom-0 h-[44%] opacity-35"
        style={{
          backgroundImage:
            "linear-gradient(90deg, rgb(0 0 0 / 0.25) 1px, transparent 1px), linear-gradient(0deg, rgb(0 0 0 / 0.25) 1px, transparent 1px)",
          backgroundSize: "7% 18%",
        }}
      />
    </div>
  );
}

function PreviewHotbar() {
  return (
    <div className="absolute inset-x-0 bottom-[3.5%] flex justify-center">
      <div className="flex border border-black/55 bg-black/35 p-[2px]" style={{ gap: "2px" }}>
        {HOTBAR_SLOTS.map((slot) => (
          <div
            key={`hotbar-slot-${slot}`}
            className={cn(
              "mc-preview-slot",
              slot === 0 && "outline outline-1 outline-white/80 outline-offset-[1px]",
            )}
            style={{ width: "clamp(10px, 3cqw, 24px)", aspectRatio: "1 / 1" }}
          />
        ))}
      </div>
    </div>
  );
}

function ChatScene({ scene }: { scene: ChatRenderScene }) {
  return (
    <div
      className={cn(
        "absolute inset-x-[4%] bottom-[5%] flex",
        scene.channel === "outgoing" ? "justify-end" : "justify-start",
      )}
    >
      <div className="max-w-[80%] bg-black/45 px-[2.2%] py-[1.4%]">
        <MinecraftText runs={scene.lines} className="mc-preview-chat" />
      </div>
    </div>
  );
}

function ActionBarScene({ runs }: { runs: MinecraftTextRun[] }) {
  return (
    <>
      <div className="absolute inset-x-[6%] bottom-[16%] flex justify-center">
        <MinecraftText runs={runs} className="mc-preview-actionbar max-w-full text-center" />
      </div>
      <PreviewHotbar />
    </>
  );
}

function TitleScene({ scene }: { scene: TitleRenderScene }) {
  if (scene.cleared) {
    return (
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="mc-preview-text rounded-sm bg-black/35 px-3 py-2 text-[clamp(11px,2.4cqw,18px)] text-white/70">
          Title cleared
        </div>
      </div>
    );
  }
  const hasText =
    runsToPlainText(scene.title).length > 0 || runsToPlainText(scene.subtitle).length > 0;
  if (!hasText) {
    if (!scene.times) return null;
    const items = [
      { label: "Fade in", value: `${scene.times.fadeIn} ticks` },
      { label: "Stay", value: `${scene.times.stay} ticks` },
      { label: "Fade out", value: `${scene.times.fadeOut} ticks` },
    ];
    return (
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="mc-preview-text flex gap-[3%] border border-white/15 bg-black/45 px-[4%] py-[3%] text-white/90">
          {items.map((item) => (
            <div key={item.label} className="text-center">
              <div className="text-white/60">{item.label}</div>
              <div className="font-bold">{item.value}</div>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="absolute inset-x-[8%] top-[22%] flex flex-col items-center gap-[1.5%] text-center">
      {runsToPlainText(scene.title).length > 0 ? (
        <MinecraftText runs={scene.title} className="mc-preview-title" />
      ) : null}
      {runsToPlainText(scene.subtitle).length > 0 ? (
        <MinecraftText runs={scene.subtitle} className="mc-preview-subtitle" />
      ) : null}
    </div>
  );
}

function BossBarScene({ scene }: { scene: BossBarRenderScene }) {
  const health = Math.max(0, Math.min(1, scene.health ?? 1));
  const darkened = (scene.flags & 0x1) !== 0 && !scene.removed;
  return (
    <div className="absolute inset-0">
      {darkened ? <div className="absolute inset-0 bg-black/35" /> : null}
      <div
        className={cn(
          "absolute inset-x-[10%] top-[8%] flex flex-col items-center",
          scene.removed && "opacity-45",
        )}
      >
        {runsToPlainText(scene.title).length > 0 ? (
          <MinecraftText runs={scene.title} className="mc-preview-boss-title text-center" />
        ) : null}
        <div
          className="relative mt-[1.6%] w-[66%] min-w-[120px] border border-black/70 bg-[#1f1f1f]/85"
          style={{ height: "clamp(6px, 1.55cqw, 12px)" }}
        >
          <div
            className="h-full"
            style={{
              width: `${health * 100}%`,
              backgroundColor: BOSS_COLORS[scene.color],
            }}
          />
          {scene.dividers > 1
            ? Array.from(
                { length: scene.dividers - 1 },
                (_, step) => ((step + 1) / scene.dividers) * 100,
              ).map((left) => (
                <div
                  key={left}
                  className="absolute inset-y-0 w-px bg-black/55"
                  style={{ left: `${left}%` }}
                />
              ))
            : null}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-1/3 bg-white/15" />
        </div>
        {scene.removed ? (
          <div className="mc-preview-text mt-[1%] text-[clamp(8px,1.8cqw,13px)] text-white/80">
            Boss bar removed
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ScoreboardScene({ scene }: { scene: ScoreboardRenderScene }) {
  const hasTitle = runsToPlainText(scene.title).length > 0;
  const hasLines = scene.lines.length > 0;
  return (
    <div className="absolute right-[4%] top-[22%] flex max-w-[46%] min-w-[110px] flex-col items-stretch">
      <div className="bg-black/45 px-[8%] py-[6%]">
        {scene.removed ? (
          <div className="mc-preview-text mc-preview-scoreboard text-center text-white/80">
            Objective removed
          </div>
        ) : hasTitle ? (
          <div className="mb-[3%] text-center">
            <MinecraftText runs={scene.title} className="mc-preview-scoreboard" />
          </div>
        ) : null}
        {!scene.removed && hasLines ? (
          <div className="flex flex-col gap-[1px]">
            {scene.lines.map((line, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: score lines are a single packet's fixed, ordered sidebar rows
              <div key={index} className="flex items-start justify-between gap-[8px]">
                <MinecraftText runs={line.display} className="mc-preview-scoreboard" />
                {line.value ? (
                  <MinecraftText
                    runs={parseLegacyRuns(line.value).map((run) => ({
                      ...run,
                      style: { ...run.style, color: "#FF5555" },
                    }))}
                    className="mc-preview-scoreboard shrink-0"
                  />
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
        {!scene.removed && !hasLines && !hasTitle ? (
          <div className="mc-preview-text mc-preview-scoreboard text-center text-white/75">
            Scoreboard
          </div>
        ) : null}
      </div>
    </div>
  );
}

function TabListScene({ scene }: { scene: TabListRenderScene }) {
  const players = scene.players.slice(0, 30);
  const columns = players.length > 12 ? 3 : players.length > 4 ? 2 : 1;
  const hasHeader = runsToPlainText(scene.header).length > 0;
  const hasFooter = runsToPlainText(scene.footer).length > 0;
  if (players.length === 0 && !hasHeader && !hasFooter) {
    return (
      <div className="absolute inset-x-0 top-[6%] flex justify-center px-[8%]">
        <div className="flex w-full max-w-[84%] flex-col gap-[clamp(2px,1cqw,8px)] bg-black/40 px-[3%] py-[2.5%]">
          <div className="mc-preview-text mc-preview-tab text-center text-white/75">
            {scene.label}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="absolute inset-x-0 top-[6%] flex justify-center px-[8%]">
      <div className="flex max-h-[88%] w-full max-w-[84%] flex-col gap-[clamp(2px,1cqw,8px)] overflow-hidden bg-black/40 px-[3%] py-[2.5%]">
        {hasHeader ? (
          <MinecraftText runs={scene.header} className="mc-preview-tab text-center" />
        ) : null}
        {players.length > 0 ? (
          <div
            className="grid gap-x-[4%] gap-y-[clamp(1px,0.7cqw,5px)]"
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
          >
            {players.map((player, index) => {
              const nameText = runsToPlainText(player.name);
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: tab-list rows are fixed for one packet scene; names can repeat
                <div key={`${nameText}-${index}`} className="flex min-w-0 items-center gap-[2%]">
                  <span
                    className="shrink-0 border border-black/60"
                    style={{
                      width: "clamp(8px, 1.9cqw, 15px)",
                      aspectRatio: "1 / 1",
                      backgroundColor: avatarColor(nameText),
                    }}
                  />
                  <MinecraftText
                    runs={player.name}
                    className="mc-preview-tab min-w-0 flex-1 truncate"
                  />
                  {player.ping !== null ? (
                    <span
                      className="mc-preview-text mc-preview-tab shrink-0"
                      style={{
                        color: pingColor(player.ping),
                        textShadow: "0.09em 0.09em 0 rgb(0 0 0 / 0.45)",
                      }}
                    >
                      {player.ping}
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
        {hasFooter ? (
          <MinecraftText runs={scene.footer} className="mc-preview-tab text-center" />
        ) : null}
      </div>
    </div>
  );
}

function SlotItemTile({ item }: { item: MenuSlotRender }) {
  return (
    <span
      className="relative flex h-full w-full items-center justify-center"
      title={`${item.itemName}${item.count > 1 ? ` x${item.count}` : ""} · ${item.itemId}`}
    >
      <span
        className="block border border-black/50 shadow-[inset_1px_1px_0_rgb(255_255_255/0.35)]"
        style={{
          width: "48%",
          aspectRatio: "1 / 1",
          backgroundColor: avatarColor(item.itemId),
        }}
      />
      {item.count > 1 ? (
        <span
          className="mc-preview-text absolute bottom-0 right-0.5 text-[0.72em] leading-none text-white"
          style={{ textShadow: "0.09em 0.09em 0 #000" }}
        >
          {item.count}
        </span>
      ) : null}
    </span>
  );
}

function SlotGrid({
  columns,
  rows,
  startSlot,
  slotCount,
  itemsBySlot,
  focusSlot,
}: {
  columns: number;
  rows: number;
  startSlot: number;
  slotCount: number;
  itemsBySlot: ReadonlyMap<number, MenuSlotRender>;
  focusSlot: number | null;
}) {
  const count = Math.max(1, columns);
  const rowKeys = Array.from({ length: Math.max(0, rows) }, (_, row) => `slot-row-${row}`);
  const cellKeys = Array.from({ length: count }, (_, col) => `slot-cell-${col}`);
  const maxSlots = Math.max(0, slotCount);
  return (
    <div className="flex flex-col" style={{ gap: "2px" }}>
      {rowKeys.map((rowKey, rowIndex) => (
        <div
          key={rowKey}
          className="grid"
          style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))`, gap: "2px" }}
        >
          {cellKeys.map((cellKey, colIndex) => {
            const offset = rowIndex * count + colIndex;
            const slot = startSlot + offset;
            const item = offset < maxSlots ? itemsBySlot.get(slot) : undefined;
            const focused = focusSlot === slot && offset < maxSlots;
            return (
              <div
                key={cellKey}
                className={cn(
                  "mc-preview-slot relative aspect-square",
                  focused && "outline outline-2 outline-[#FFE066] -outline-offset-1",
                )}
              >
                {item ? <SlotItemTile item={item} /> : null}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function MenuScene({ scene }: { scene: MenuRenderScene }) {
  const titleRuns = mapDefaultWhiteToDark(scene.title);
  const hasTitle = runsToPlainText(titleRuns).length > 0;
  const containerCols = Math.max(0, Math.min(9, scene.columns));
  const containerRows = Math.max(0, Math.min(6, scene.rows));
  const hasContainer = containerCols > 0 && containerRows > 0;
  const inventoryCols = Math.max(0, Math.min(9, scene.inventoryColumns));
  const inventoryRows = Math.max(0, Math.min(4, scene.inventoryRows));
  const hasInventory = inventoryCols > 0 && inventoryRows > 0;
  const hasHotbar = scene.hasHotbar;
  const fallbackEmpty = !hasContainer && !hasInventory && !hasHotbar;
  const singleSlot =
    hasContainer &&
    containerCols === 1 &&
    containerRows === 1 &&
    !hasInventory &&
    !hasHotbar &&
    scene.focusSlot !== null;
  const totalRows =
    (hasContainer ? containerRows : 0) + (hasInventory ? inventoryRows : 0) + (hasHotbar ? 1 : 0) ||
    3;
  const panelWidth = singleSlot
    ? "min(44%, 250px)"
    : `min(72%, ${Math.max(230, 460 - Math.max(0, totalRows - 4) * 28)}px)`;
  const itemsBySlot = new Map(scene.slots.map((slot) => [slot.slot, slot]));
  const containerSlotCount =
    scene.containerSlots > 0 ? scene.containerSlots : containerCols * containerRows;
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/45 p-[4%]">
      <div
        className="mc-preview-slot w-full min-w-[190px] rounded-[2px] border-2 border-black p-[clamp(6px,1.8cqw,14px)]"
        style={{ width: panelWidth }}
      >
        <div className="text-center">
          {hasTitle ? (
            <MinecraftText runs={titleRuns} className="mc-preview-menu-title" shadow={false} />
          ) : (
            <span className="mc-preview-text mc-preview-menu-title text-[#404040]">Menu</span>
          )}
        </div>
        {scene.cursor ? (
          <div className="mt-[clamp(2px,0.7cqw,5px)] flex items-center justify-end gap-[clamp(2px,0.7cqw,5px)]">
            <span className="mc-preview-text text-[clamp(7px,1.4cqw,11px)] text-[#404040]">
              Cursor
            </span>
            <div
              className="mc-preview-slot relative border border-black/50"
              style={{ width: "clamp(14px, 3.2cqw, 22px)", aspectRatio: "1 / 1" }}
            >
              <SlotItemTile item={scene.cursor} />
            </div>
          </div>
        ) : null}
        <div className="mt-[clamp(4px,1.5cqw,10px)] flex flex-col gap-[clamp(4px,1.2cqw,8px)]">
          {hasContainer ? (
            <SlotGrid
              columns={containerCols}
              rows={containerRows}
              startSlot={scene.containerStart}
              slotCount={Math.min(containerSlotCount, containerCols * containerRows)}
              itemsBySlot={itemsBySlot}
              focusSlot={scene.focusSlot}
            />
          ) : null}
          {hasInventory ? (
            <div className={cn(hasContainer && "mt-[clamp(4px,1.4cqw,10px)]")}>
              <SlotGrid
                columns={inventoryCols}
                rows={inventoryRows}
                startSlot={scene.inventoryStart}
                slotCount={inventoryCols * inventoryRows}
                itemsBySlot={itemsBySlot}
                focusSlot={scene.focusSlot}
              />
            </div>
          ) : null}
          {hasHotbar ? (
            <div className="mt-[clamp(2px,0.8cqw,6px)]">
              <SlotGrid
                columns={9}
                rows={1}
                startSlot={scene.hotbarStart}
                slotCount={9}
                itemsBySlot={itemsBySlot}
                focusSlot={scene.focusSlot}
              />
            </div>
          ) : null}
          {fallbackEmpty ? (
            <SlotGrid
              columns={9}
              rows={3}
              startSlot={0}
              slotCount={27}
              itemsBySlot={itemsBySlot}
              focusSlot={scene.focusSlot}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function DialogScene({ scene }: { scene: DialogRenderScene }) {
  const { dialog } = scene;
  const buttons = dialog.exitButton ? [...dialog.buttons, dialog.exitButton] : dialog.buttons;
  const columns = Math.max(1, Math.min(3, dialog.columns || 1, Math.max(1, buttons.length)));
  const bodyRows = dialog.body.slice(0, 8);
  const inputRows = uniqueKeyed(
    dialog.inputs.slice(0, 8),
    (input) => `${input.type}:${input.key}:${input.label}`,
  );
  const buttonRows = uniqueKeyed(buttons.slice(0, 12), (button) => button.label);
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/55 p-[4%]">
      <div className="flex max-h-[94%] w-[min(78%,440px)] min-w-[200px] flex-col gap-[clamp(3px,0.9cqw,8px)] overflow-y-auto overflow-x-hidden rounded-[2px] border-2 border-black bg-[#1a1a1a]/95 p-[clamp(8px,1.8cqw,16px)] shadow-[inset_2px_2px_0_rgb(255_255_255/0.14),inset_-2px_-2px_0_rgb(0_0_0/0.7)]">
        <div className="text-center">
          <MinecraftText
            runs={parseLegacyRuns(dialog.titleMotd || dialog.title)}
            className="mc-preview-dialog font-bold"
          />
        </div>
        <div className="h-px w-full bg-white/10" />
        {bodyRows.map((entry, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: dialog body entries are an ordered list from one immutable scene
          <div key={index} className="flex items-start gap-[2%]">
            {entry.kind === "item" ? (
              <div
                className="mc-preview-slot relative flex shrink-0 items-center justify-center"
                title={entry.itemId}
                style={{ width: "clamp(16px, 4.2cqw, 28px)", aspectRatio: "1 / 1" }}
              >
                <span
                  className="border border-black/40"
                  style={{
                    width: "42%",
                    aspectRatio: "1 / 1",
                    backgroundColor: avatarColor(entry.itemId ?? "item"),
                  }}
                />
                {(entry.itemCount ?? 1) > 1 ? (
                  <span className="mc-preview-text absolute bottom-0 right-0.5 text-[0.8em] text-white">
                    {entry.itemCount}
                  </span>
                ) : null}
              </div>
            ) : null}
            <MinecraftText
              runs={parseLegacyRuns(entry.textMotd || entry.text)}
              className="mc-preview-dialog min-w-0 flex-1 pt-[0.15em]"
            />
          </div>
        ))}
        {inputRows.map(({ key, item: input }) => {
          const interactive = input.type === "boolean" || input.type === "single_option";
          return (
            <div key={key} className="flex flex-col gap-[clamp(1px,0.4cqw,3px)]">
              {input.labelVisible ? (
                <MinecraftText
                  runs={parseLegacyRuns(input.labelMotd || input.label)}
                  className="mc-preview-dialog text-white/85"
                />
              ) : null}
              {interactive ? (
                <div className="mc-preview-button flex w-full items-center justify-center px-2 py-[0.32em]">
                  <MinecraftText
                    runs={parseLegacyRuns(input.valueMotd || input.valueText)}
                    className="mc-preview-dialog text-center"
                  />
                </div>
              ) : (
                <div className="mc-preview-input flex min-h-[1.65em] w-full items-center px-2 py-[0.24em]">
                  <MinecraftText
                    runs={parseLegacyRuns(input.valueMotd || input.valueText)}
                    className="mc-preview-dialog min-w-0 flex-1"
                  />
                </div>
              )}
            </div>
          );
        })}
        {buttonRows.length > 0 ? (
          <div
            className="mt-[clamp(1px,0.4cqw,3px)] grid gap-[clamp(3px,0.8cqw,6px)]"
            style={{
              gridTemplateColumns: `repeat(${Math.min(columns, buttonRows.length)}, minmax(0, 1fr))`,
            }}
          >
            {buttonRows.map(({ key, item: button }) => (
              <div
                key={key}
                title={button.tooltip ?? undefined}
                className="mc-preview-button flex min-h-[1.6em] items-center justify-center px-[0.6em] py-[0.38em]"
              >
                <MinecraftText
                  runs={parseLegacyRuns(button.labelMotd || button.label)}
                  className="mc-preview-dialog text-center leading-tight"
                />
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ServerListScene({ scene }: { scene: ServerListRenderScene }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-[#1b1b1b]/85 p-[6%]">
      <div className="flex w-full items-center gap-[3%] border border-black/70 bg-[#2b2b2b]/85 p-[3%] shadow-[inset_1px_1px_0_rgb(255_255_255/0.1)]">
        <div
          className="mc-preview-slot shrink-0 overflow-hidden"
          style={{ width: "clamp(28px, 8cqw, 52px)", aspectRatio: "1 / 1" }}
        >
          <div
            className="h-full w-full"
            style={{
              background:
                "linear-gradient(135deg, #7bc96b 0 34%, #4c8a3b 34% 58%, #8b5a2b 58% 78%, #355b28 78%)",
            }}
          />
        </div>
        <div className="min-w-0 flex-1">
          <MinecraftText runs={scene.motd} className="mc-preview-server-motd" />
        </div>
        <div className="flex h-[clamp(14px,4cqw,26px)] shrink-0 items-end gap-[2px]">
          {PING_BAR_HEIGHTS.map((height) => (
            <div
              key={height}
              className="w-[clamp(2px,0.6cqw,4px)] bg-[#55FF55]"
              style={{ height: `${height}%` }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function DisconnectScene({ scene }: { scene: DisconnectRenderScene }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-[3%] bg-black/55 px-[10%] text-center">
      <div className="mc-preview-text text-[clamp(8px,1.9cqw,14px)] text-white/55">
        Disconnected
      </div>
      <MinecraftText runs={scene.reason} className="mc-preview-disconnect" />
    </div>
  );
}

function TeamScene({ scene }: { scene: TeamRenderScene }) {
  const members = scene.players.slice(0, 12);
  const memberRows = uniqueKeyed(members, (member) => member);
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-[clamp(5px,1.8cqw,14px)] px-[8%]">
      <div className="flex items-center gap-[clamp(4px,1.2cqw,10px)] bg-black/45 px-[3%] py-[1.8%]">
        {scene.teamColor ? (
          <span
            className="shrink-0 border border-black/50"
            style={{
              width: "clamp(8px, 2.2cqw, 16px)",
              aspectRatio: "1 / 1",
              backgroundColor: scene.teamColor,
            }}
          />
        ) : null}
        <MinecraftText runs={scene.sample} className="mc-preview-team" />
      </div>
      {members.length > 0 ? (
        <div className="flex max-w-full flex-wrap items-center justify-center gap-[clamp(2px,0.8cqw,6px)]">
          {memberRows.map(({ key, item: member }) => (
            <span
              key={key}
              className="mc-preview-text rounded-sm bg-black/35 px-1.5 py-0.5 text-[clamp(7px,1.55cqw,12px)] text-white/80"
            >
              {member}
            </span>
          ))}
          {scene.players.length > members.length ? (
            <span className="mc-preview-text text-[clamp(7px,1.55cqw,12px)] text-white/60">
              +{scene.players.length - members.length}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function TextScene({ scene }: { scene: TextRenderScene }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center p-[5%]">
      <div className="flex max-h-[88%] w-[min(86%,560px)] flex-col gap-[clamp(4px,1.3cqw,10px)] overflow-hidden rounded-[2px] border border-white/10 bg-black/55 p-[clamp(8px,2.4cqw,18px)] shadow-[inset_1px_1px_0_rgb(255_255_255/0.08)]">
        {scene.entries.length === 0 ? (
          <div className="mc-preview-text mc-preview-chat text-center text-white/85">
            {scene.label}
          </div>
        ) : (
          scene.entries.map((entry, index) => {
            const valueText = runsToPlainText(entry.runs);
            const showLabel = entry.label && entry.label !== valueText;
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: duplicate text entries are possible; list order is fixed per scene
              <div key={`${entry.label}-${index}`} className="flex flex-col gap-[1px]">
                {showLabel ? (
                  <span className="mc-preview-text text-[clamp(7px,1.55cqw,12px)] text-white/55">
                    {entry.label}
                  </span>
                ) : null}
                <MinecraftText runs={entry.runs} className="mc-preview-chat" />
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function UnsupportedScene({ scene }: { scene: UnsupportedRenderScene }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/35 p-[6%]">
      <div className="flex w-[min(82%,480px)] flex-col items-center gap-[clamp(4px,1.2cqw,10px)] rounded-[2px] border border-white/10 bg-black/55 px-[4%] py-[3%] text-center">
        <span className="mc-preview-text text-[clamp(11px,2.3cqw,18px)] text-white/85">
          No visual preview
        </span>
        <span className="font-sans text-[clamp(9px,1.65cqw,13px)] leading-relaxed text-white/65">
          {scene.message}
        </span>
        <span className="font-mono text-[clamp(7px,1.45cqw,11px)] leading-relaxed text-white/40">
          {scene.supported.slice(0, 7).join(" · ")}
        </span>
      </div>
    </div>
  );
}

function renderScene(scene: PacketRenderScene) {
  switch (scene.kind) {
    case "chat":
      return <ChatScene scene={scene} />;
    case "action_bar":
      return <ActionBarScene runs={scene.text} />;
    case "title":
      return <TitleScene scene={scene} />;
    case "boss_bar":
      return <BossBarScene scene={scene} />;
    case "scoreboard":
      return <ScoreboardScene scene={scene} />;
    case "tab_list":
      return <TabListScene scene={scene} />;
    case "menu":
      return <MenuScene scene={scene} />;
    case "dialog":
      return <DialogScene scene={scene} />;
    case "server_list":
      return <ServerListScene scene={scene} />;
    case "disconnect":
      return <DisconnectScene scene={scene} />;
    case "team":
      return <TeamScene scene={scene} />;
    case "map":
      return <MapScene scene={scene} />;
    case "chunk":
      return <ChunkScene scene={scene} />;
    case "entity":
      return <EntityScene scene={scene} />;
    case "text":
      return <TextScene scene={scene} />;
    case "unsupported":
      return <UnsupportedScene scene={scene} />;
  }
}

const STAGE_STYLES: CSSProperties = { fontKerning: "none" };

/** 16:9 Minecraft preview viewport for one resolved packet scene. */
export function PacketRenderStage({ scene }: { scene: PacketRenderScene }) {
  return (
    <div
      className="packet-render-stage rounded-md border border-line-strong shadow-[0_14px_36px_-18px_rgb(0_0_0/0.8)]"
      style={STAGE_STYLES}
      role="img"
      aria-label={`${scene.label} Minecraft preview`}
      data-scene-kind={scene.kind}
    >
      <PreviewBackdrop />
      <div className="relative z-10 h-full w-full">{renderScene(scene)}</div>
    </div>
  );
}
