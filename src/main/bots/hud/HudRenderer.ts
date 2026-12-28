import type { Frame } from "mineflayer-headless-render";
import { clamp } from "../entities/geometry";
import type {
  BotBossBar,
  BotEffectState,
  BotHudState,
  BotItemStack,
  BotScoreboard,
  BotWindowSnapshot,
  HudRenderOptions,
} from "../types";
import { HudPainter, type Rgba, textCharsForWidth, wrapMotdLines } from "./HudPainter";
import { ItemIconResolver } from "./itemIcons";
import { DEFAULT_TEXT_COLOR, hexToRgba } from "./motd";
import { ARMOR_SPRITE, BUBBLE_SPRITE, HEART_SPRITE, HUNGER_SPRITE } from "./sprites";

export interface HudRenderResult {
  surfaces: string[];
  scale: number;
}

const BLACK = hexToRgba("#000000");
const WHITE = hexToRgba("#FFFFFF");
const BOSS_COLORS: Record<string, string> = {
  pink: "#FF7FFF",
  blue: "#4A7DFF",
  red: "#FF4444",
  green: "#55FF55",
  yellow: "#FFFF55",
  purple: "#B455FF",
  white: "#FFFFFF",
};

const EMPTY_HEART_PALETTE: Record<string, Rgba> = {
  R: hexToRgba("#3B1919"),
  W: hexToRgba("#2A1111"),
};
const FULL_HEART_PALETTE: Record<string, Rgba> = {
  R: hexToRgba("#FF3B3B"),
  W: hexToRgba("#FFB0B0"),
};
const GOLD_HEART_PALETTE: Record<string, Rgba> = {
  R: hexToRgba("#FFB000"),
  W: hexToRgba("#FFE680"),
};
const EMPTY_ARMOR_PALETTE: Record<string, Rgba> = { A: hexToRgba("#343434") };
const FULL_ARMOR_PALETTE: Record<string, Rgba> = { A: hexToRgba("#D8D8D8") };
const EMPTY_HUNGER_PALETTE: Record<string, Rgba> = {
  M: hexToRgba("#3A2A1E"),
  W: hexToRgba("#2A1E16"),
  B: hexToRgba("#3C3C3C"),
};
const FULL_HUNGER_PALETTE: Record<string, Rgba> = {
  M: hexToRgba("#B86A2C"),
  W: hexToRgba("#E8B070"),
  B: hexToRgba("#E8E0D0"),
};
const BUBBLE_PALETTE: Record<string, Rgba> = {
  B: hexToRgba("#49A8FF"),
  W: hexToRgba("#D6F2FF"),
};

function chooseScale(width: number): number {
  return clamp(Math.round(width / 640), 1, 3);
}

function drawCrosshair(painter: HudPainter): void {
  const cx = Math.floor(painter.width / 2);
  const cy = Math.floor(painter.height / 2);
  const shadow = hexToRgba("#000000", 170);
  const bright = hexToRgba("#FFFFFF", 225);
  for (const [dx, dy] of [
    [-4, 0],
    [2, 0],
    [0, -4],
    [0, 2],
  ] as const) {
    painter.fillRect(cx + dx + 1, cy + dy + 1, 3, 1, shadow);
  }
  painter.fillRect(cx - 4, cy, 4, 1, bright);
  painter.fillRect(cx + 2, cy, 4, 1, bright);
  painter.fillRect(cx, cy - 4, 1, 4, bright);
  painter.fillRect(cx, cy + 2, 1, 4, bright);
}

function drawTitle(painter: HudPainter, hud: BotHudState): boolean {
  const title = hud.title;
  if (!title || (!title.title && !title.subtitle)) return false;
  const centerX = painter.width / 2;
  let y = painter.height < 200 ? 18 : 42;
  if (title.title) {
    const fontScale = painter.width >= 420 ? 2 : 1;
    const metrics = painter.drawText(title.title, centerX, y, {
      fontScale,
      align: "center",
      maxWidth: painter.width - 24,
      maxLines: 2,
    });
    y += Math.min(metrics.lineCount, 2) * 9 * fontScale + 4;
  }
  if (title.subtitle) {
    painter.drawText(title.subtitle, centerX, y, {
      align: "center",
      maxWidth: painter.width - 24,
      maxLines: 2,
    });
  }
  return true;
}

function drawBossBars(painter: HudPainter, bars: BotBossBar[]): boolean {
  if (bars.length === 0) return false;
  const barWidth = Math.min(182, painter.width - 28);
  const x = Math.round((painter.width - barWidth) / 2);
  let y = 8;
  for (const bar of bars.slice(0, 5)) {
    const titleMetrics = painter.layoutText(bar.titleMotd || bar.title, {
      maxWidth: barWidth,
    });
    painter.drawTextBlock(titleMetrics, painter.width / 2, y, {
      align: "center",
      maxLines: 1,
      shadow: true,
    });
    const lineY = y + 11;
    painter.fillRect(x - 1, lineY - 1, barWidth + 2, 7, hexToRgba("#000000", 170));
    painter.fillRect(x, lineY, barWidth, 5, hexToRgba("#2A2A2A", 220));
    const color = hexToRgba(BOSS_COLORS[bar.color] ?? BOSS_COLORS.white!, 255);
    const fillWidth = Math.round(barWidth * clamp(bar.health, 0, 1));
    if (fillWidth > 0) painter.fillRect(x, lineY, fillWidth, 5, color);
    painter.fillRect(x, lineY, barWidth, 1, hexToRgba("#FFFFFF", 50));
    if (bar.dividers > 1) {
      for (let tick = 1; tick < bar.dividers; tick += 1) {
        const tickX = x + Math.round((barWidth * tick) / bar.dividers);
        painter.fillRect(tickX, lineY, 1, 5, hexToRgba("#000000", 150));
      }
    }
    y += 26;
  }
  return true;
}

function drawScoreboard(painter: HudPainter, sidebar: BotScoreboard | null): boolean {
  if (!sidebar || (!sidebar.title && sidebar.items.length === 0)) return false;
  const items = sidebar.items.slice(0, 15);
  const padding = 4;
  const maxPanelWidth = Math.min(236, Math.max(96, painter.width * 0.46));
  const scoreWidth = Math.max(0, ...items.map((item) => String(item.value).length)) * 6;
  const maxTextChars = Math.max(
    8,
    Math.floor((maxPanelWidth - padding * 2 - (scoreWidth > 0 ? scoreWidth + 4 : 0)) / 6),
  );
  const titleChars = textCharsForWidth(maxPanelWidth - padding * 2);
  const titleLines = wrapMotdLines(sidebar.titleMotd || sidebar.title, titleChars);
  const itemLines: Array<{ motd: string; length: number; score: number | null }> = [];
  for (const item of items) {
    const wrapped = wrapMotdLines(item.displayMotd || item.displayName, maxTextChars);
    wrapped.forEach((line, index) => {
      itemLines.push({
        ...line,
        score: index === wrapped.length - 1 ? item.value : null,
      });
    });
  }
  const longest = Math.max(
    ...titleLines.map((line) => line.length * 6),
    ...itemLines.map((line) => line.length * 6 + (line.score === null ? 0 : scoreWidth + 4)),
    0,
  );
  const panelWidth = Math.min(maxPanelWidth, longest + padding * 2);
  const titleHeight = titleLines.length * 9;
  const panelHeight =
    padding * 2 + titleHeight + (itemLines.length > 0 ? 2 : 0) + itemLines.length * 9;
  const x = Math.round(painter.width - panelWidth - 4);
  const y = Math.round(Math.max(34, (painter.height - panelHeight) / 2));
  painter.fillRect(x, y, panelWidth, panelHeight, hexToRgba("#000000", 128));

  let cursorY = y + padding;
  const titleMetrics = painter.layoutText(sidebar.titleMotd || sidebar.title, {
    maxWidth: panelWidth - padding * 2,
  });
  painter.drawTextBlock(titleMetrics, x + panelWidth / 2, cursorY, {
    align: "center",
    maxLines: 2,
  });
  cursorY += titleHeight + 2;
  for (const line of itemLines) {
    painter.drawText(line.motd, x + padding, cursorY, { shadow: true, maxLines: 1 });
    if (line.score !== null) {
      painter.drawText(String(line.score), x + panelWidth - padding, cursorY, {
        color: "#FF5555",
        align: "right",
        shadow: true,
      });
    }
    cursorY += 9;
  }
  return true;
}

function drawChat(painter: HudPainter, hud: BotHudState): boolean {
  if (hud.chat.length === 0) return false;
  const maxLines = 10;
  const usableChars = textCharsForWidth(painter.width - 12);
  const lines: string[] = [];
  for (const message of hud.chat) {
    const wrapped = wrapMotdLines(message.motd || message.text, usableChars);
    for (const line of wrapped) lines.push(line.motd);
  }
  const visible = lines.slice(-maxLines);
  if (visible.length === 0) return false;
  const lineHeight = 9;
  const bandHeight = visible.length * lineHeight + 4;
  const y = Math.round(painter.height - 44 - bandHeight);
  painter.fillRect(0, y, painter.width, bandHeight, hexToRgba("#000000", 118));
  visible.forEach((line, index) => {
    painter.drawText(line, 4, y + 2 + index * lineHeight, { shadow: true, maxLines: 1 });
  });
  return true;
}

function pingColor(ping: number | null): string {
  if (ping === null) return "#AAAAAA";
  if (ping < 80) return "#55FF55";
  if (ping < 180) return "#FFFF55";
  return "#FF5555";
}

function drawTabList(painter: HudPainter, hud: BotHudState): boolean {
  const { tabList } = hud;
  if (tabList.players.length === 0 && !tabList.header && !tabList.footer) return false;
  const panelWidth = Math.min(painter.width - 20, 360);
  const padding = 6;
  const innerWidth = panelWidth - padding * 2;
  const chars = textCharsForWidth(innerWidth);
  const headerLines = tabList.header ? wrapMotdLines(tabList.headerMotd, chars) : [];
  const footerLines = tabList.footer ? wrapMotdLines(tabList.footerMotd, chars) : [];
  const maxRows = Math.max(4, Math.floor((painter.height - 82) / 9));
  const players = tabList.players.slice(0, 120);
  const rowsPerColumn = Math.max(1, Math.min(20, maxRows));
  const columns = Math.max(1, Math.min(4, Math.ceil(players.length / rowsPerColumn)));
  const rows = Math.min(rowsPerColumn, Math.ceil(players.length / columns));
  const playersHeight = players.length > 0 ? rows * 9 + 3 : 0;
  const panelHeight =
    padding * 2 +
    headerLines.length * 9 +
    playersHeight +
    footerLines.length * 9 +
    (headerLines.length > 0 ? 2 : 0) +
    (footerLines.length > 0 ? 2 : 0);
  const x = Math.round((painter.width - panelWidth) / 2);
  const y = Math.max(8, Math.round((painter.height - panelHeight) / 2) - 24);
  painter.fillRect(x, y, panelWidth, panelHeight, hexToRgba("#000000", 142));
  painter.fillRect(x, y, 1, panelHeight, hexToRgba("#FFFFFF", 40));
  painter.fillRect(x + panelWidth - 1, y, 1, panelHeight, hexToRgba("#000000", 140));
  let cursorY = y + padding;
  for (const line of headerLines.slice(0, 4)) {
    painter.drawText(line.motd, x + panelWidth / 2, cursorY, { align: "center", shadow: true });
    cursorY += 9;
  }
  if (headerLines.length > 0) cursorY += 2;
  const columnWidth = innerWidth / columns;
  players.forEach((player, index) => {
    const column = Math.floor(index / rows);
    const row = index % rows;
    if (column >= columns || row >= rows) return;
    const px = x + padding + column * columnWidth;
    const py = cursorY + row * 9;
    const nameChars = Math.max(4, Math.floor(columnWidth / 6) - (player.ping === null ? 0 : 4));
    const name =
      player.name.length > nameChars ? `${player.name.slice(0, nameChars - 1)}…` : player.name;
    painter.drawText(name, px, py, { shadow: true });
    if (player.ping !== null) {
      painter.drawText(String(player.ping), px + columnWidth - 3, py, {
        color: pingColor(player.ping),
        align: "right",
        shadow: true,
      });
    }
  });
  cursorY += playersHeight;
  if (footerLines.length > 0) cursorY += 2;
  for (const line of footerLines.slice(0, 4)) {
    painter.drawText(line.motd, x + panelWidth / 2, cursorY, { align: "center", shadow: true });
    cursorY += 9;
  }
  return true;
}

function drawItemStack(
  painter: HudPainter,
  item: BotItemStack | null,
  x: number,
  y: number,
  size: number,
  interactive = true,
): void {
  if (item) {
    const iconSize = size >= 20 ? 16 : Math.max(8, size - 2);
    const iconX = x + Math.floor((size - iconSize) / 2);
    const iconY = y + Math.floor((size - iconSize) / 2);
    painter.drawItem(item.name, iconX, iconY, iconSize);
    if (item.enchanted && interactive) {
      painter.fillRect(iconX, iconY, 2, 2, hexToRgba("#C060FF", 230));
    }
    if (item.count > 1) {
      const countText = String(item.count);
      painter.drawText(countText, x + size - 1, y + size - 9, {
        align: "right",
        shadow: true,
      });
    }
    if (item.durabilityUsed !== null && item.maxDurability !== null) {
      const remaining = 1 - clamp(item.durabilityUsed / item.maxDurability, 0, 1);
      const barWidth = Math.max(4, iconSize);
      const barX = iconX;
      const barY = y + size - (size >= 20 ? 4 : 3);
      painter.fillRect(barX, barY, barWidth, 2, hexToRgba("#000000", 220));
      const fill = Math.max(1, Math.round((barWidth - 2) * remaining));
      const color = remaining > 0.5 ? "#3BFF3B" : remaining > 0.25 ? "#FFE03B" : "#FF3B3B";
      painter.fillRect(barX + 1, barY + 1, fill, 1, hexToRgba(color));
    }
  }
}

function drawSlotFrame(painter: HudPainter, x: number, y: number, size: number): void {
  painter.fillRect(x, y, size, size, hexToRgba("#8B8B8B", 255));
  painter.fillRect(x, y, size, 1, hexToRgba("#373737", 255));
  painter.fillRect(x, y, 1, size, hexToRgba("#373737", 255));
  painter.fillRect(x, y + size - 1, size, 1, hexToRgba("#FFFFFF", 255));
  painter.fillRect(x + size - 1, y, 1, size, hexToRgba("#FFFFFF", 255));
}

function drawHotbar(painter: HudPainter, hud: BotHudState): { hotbarTop: number } {
  const W = painter.width;
  const H = painter.height;
  const slotSize = clamp(Math.floor((W - 16) / 9), 14, 20);
  const hotbarWidth = slotSize * 9;
  const x = Math.round((W - hotbarWidth) / 2);
  const y = Math.round(H - slotSize - 2);

  // Selected item name, shown above the status bars.
  if (hud.heldItem) {
    painter.drawText(hud.heldItem.displayName, W / 2, y - 39, {
      align: "center",
      maxWidth: W - 20,
      maxLines: 1,
    });
  }

  // Experience bar and level.
  const xpY = y - 7;
  painter.fillRect(x, xpY, hotbarWidth, 3, hexToRgba("#000000", 190));
  painter.fillRect(
    x + 1,
    xpY + 1,
    Math.max(0, Math.round((hotbarWidth - 2) * hud.experience.progress)),
    1,
    hexToRgba("#7CFC00"),
  );
  if (hud.experience.level > 0) {
    painter.drawText(String(hud.experience.level), W / 2, xpY - 10, {
      color: "#80FF20",
      align: "center",
      shadow: true,
    });
  }

  // Status bars: hearts, armor, hunger, air, absorption.
  const iconStep = Math.max(6, Math.floor(hotbarWidth / 2 / 10));
  const rightEdge = x + hotbarWidth - 1;
  const hungerX = rightEdge - 9 - iconStep * 9;
  const statusY = y - 19;
  for (let index = 0; index < 10; index += 1) {
    const points = hud.health - index * 2;
    const px = x + 1 + index * iconStep;
    painter.drawSprite(HEART_SPRITE, px, statusY, EMPTY_HEART_PALETTE);
    if (points >= 2) painter.drawSprite(HEART_SPRITE, px, statusY, FULL_HEART_PALETTE);
    else if (points >= 1) {
      painter.drawSprite(HEART_SPRITE, px, statusY, FULL_HEART_PALETTE, { width: 5 });
    }
  }
  if (hud.absorption > 0) {
    const absorptionHearts = Math.ceil(hud.absorption / 2);
    const absorbY = statusY - 9;
    for (let index = 0; index < Math.min(10, absorptionHearts); index += 1) {
      const px = x + 1 + index * iconStep;
      painter.drawSprite(HEART_SPRITE, px, absorbY, EMPTY_HEART_PALETTE);
      painter.drawSprite(HEART_SPRITE, px, absorbY, GOLD_HEART_PALETTE);
    }
  }
  if (hud.armor > 0) {
    const armorY = statusY - 9;
    for (let index = 0; index < 10; index += 1) {
      const points = hud.armor - index * 2;
      const px = x + 1 + index * iconStep;
      painter.drawSprite(ARMOR_SPRITE, px, armorY, EMPTY_ARMOR_PALETTE);
      if (points >= 2) painter.drawSprite(ARMOR_SPRITE, px, armorY, FULL_ARMOR_PALETTE);
      else if (points >= 1) {
        painter.drawSprite(ARMOR_SPRITE, px, armorY, FULL_ARMOR_PALETTE, { width: 5 });
      }
    }
  }
  for (let index = 0; index < 10; index += 1) {
    const points = hud.food - index * 2;
    const px = hungerX + index * iconStep;
    painter.drawSprite(HUNGER_SPRITE, px, statusY, EMPTY_HUNGER_PALETTE);
    if (points >= 2) painter.drawSprite(HUNGER_SPRITE, px, statusY, FULL_HUNGER_PALETTE);
    else if (points >= 1) {
      painter.drawSprite(HUNGER_SPRITE, px, statusY, FULL_HUNGER_PALETTE, { width: 5 });
    }
  }
  if (hud.oxygenLevel < hud.maxOxygenLevel) {
    const bubbles = Math.ceil((hud.oxygenLevel / hud.maxOxygenLevel) * 10);
    const bubbleStep = Math.max(6, Math.min(8, iconStep));
    const bubbleY = statusY - 9;
    for (let index = 0; index < Math.min(10, bubbles); index += 1) {
      const px = rightEdge - 6 - (index + 1) * bubbleStep;
      painter.drawSprite(BUBBLE_SPRITE, px, bubbleY, BUBBLE_PALETTE);
    }
  }

  // Hotbar background and slots.
  painter.fillRect(x - 1, y - 1, hotbarWidth + 2, slotSize + 2, hexToRgba("#000000", 150));
  for (let index = 0; index < 9; index += 1) {
    const slotX = x + index * slotSize;
    const selected = index === hud.selectedSlot;
    painter.fillRect(slotX + 1, y + 1, slotSize - 2, slotSize - 2, hexToRgba("#2C2C2C", 205));
    painter.fillRect(slotX + 1, y + 1, slotSize - 2, 1, hexToRgba("#000000", 170));
    painter.fillRect(slotX + 1, y + 1, 1, slotSize - 2, hexToRgba("#000000", 170));
    if (selected) {
      painter.fillRect(slotX, y, slotSize, 2, WHITE);
      painter.fillRect(slotX, y + slotSize - 2, slotSize, 2, WHITE);
      painter.fillRect(slotX, y, 2, slotSize, WHITE);
      painter.fillRect(slotX + slotSize - 2, y, 2, slotSize, WHITE);
    }
    drawItemStack(painter, hud.hotbar[index] ?? null, slotX, y, slotSize);
  }
  return { hotbarTop: y };
}

function formatEffectDuration(effect: BotEffectState): string {
  if (effect.durationSeconds < 0) return "**:**";
  const minutes = Math.floor(effect.durationSeconds / 60);
  const seconds = effect.durationSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function drawEffects(painter: HudPainter, effects: BotEffectState[]): boolean {
  if (effects.length === 0) return false;
  const lines = effects.slice(0, 8).map((effect) => {
    const level = effect.amplifier > 0 ? ` ${effect.amplifier + 1}` : "";
    return `${effect.name}${level}  ${formatEffectDuration(effect)}`;
  });
  const width = Math.max(...lines.map((line) => line.length * 6)) + 8;
  const x = Math.round(painter.width - width - 4);
  const y = 6;
  painter.fillRect(x, y, width, lines.length * 9 + 4, hexToRgba("#000000", 120));
  lines.forEach((line, index) => {
    painter.drawText(line, x + width - 4, y + 2 + index * 9, { align: "right", shadow: true });
  });
  return true;
}

function drawMenu(painter: HudPainter, menu: BotWindowSnapshot): void {
  const W = painter.width;
  const H = painter.height;
  painter.fillRect(0, 0, W, H, hexToRgba("#000000", 145));
  const slotSize = W < 220 ? 14 : W < 300 ? 16 : 18;
  const columns =
    menu.containerSlots === 0 ? 0 : menu.containerSlots <= 5 ? menu.containerSlots : 9;
  const containerRows = columns > 0 ? Math.ceil(menu.containerSlots / columns) : 0;
  const containerSlotCount = Math.min(menu.containerSlots, menu.slots.length);
  const inventorySlots = menu.slots.slice(
    menu.inventoryStart,
    Math.min(menu.inventoryStart + 27, menu.inventoryEnd),
  );
  const hotbarSlots = menu.slots.slice(
    menu.hotbarStart,
    Math.min(menu.hotbarStart + 9, menu.slots.length),
  );
  const padding = 7;
  const panelWidth = 9 * slotSize + padding * 2;
  const titleMetrics = painter.layoutText(menu.titleMotd || menu.title, {
    color: "#404040",
    maxWidth: panelWidth - padding * 2,
  });
  const titleLines = Math.min(2, titleMetrics.lineCount);
  const titleHeight = titleLines * 9;
  const contentHeight =
    (containerRows > 0 ? containerRows * slotSize : 0) +
    (containerRows > 0 && inventorySlots.length > 0 ? 6 : 0) +
    Math.ceil(inventorySlots.length / 9) * slotSize +
    (inventorySlots.length > 0 && hotbarSlots.length > 0 ? 4 : 0) +
    Math.ceil(hotbarSlots.length / 9) * slotSize;
  const panelHeight = padding * 2 + titleHeight + 4 + contentHeight;
  const panelX = Math.round((W - panelWidth) / 2);
  const panelY = Math.round((H - panelHeight) / 2);

  painter.fillRect(panelX - 2, panelY - 2, panelWidth + 4, panelHeight + 4, BLACK);
  painter.fillRect(panelX, panelY, panelWidth, panelHeight, hexToRgba("#C6C6C6"));
  painter.fillRect(panelX, panelY, panelWidth, 1, WHITE);
  painter.fillRect(panelX, panelY, 1, panelHeight, WHITE);
  painter.fillRect(panelX + panelWidth - 1, panelY, 1, panelHeight, hexToRgba("#555555"));
  painter.fillRect(panelX, panelY + panelHeight - 1, panelWidth, 1, hexToRgba("#555555"));

  painter.drawTextBlock(titleMetrics, panelX + panelWidth / 2, panelY + padding, {
    align: "center",
    shadow: false,
    maxLines: 2,
  });
  let cursorY = panelY + padding + titleHeight + 4;
  const drawSlot = (slotIndex: number, x: number, y: number) => {
    drawSlotFrame(painter, x, y, slotSize);
    const item =
      slotIndex >= 0 && slotIndex < menu.slots.length ? (menu.slots[slotIndex] ?? null) : null;
    drawItemStack(painter, item, x, y, slotSize, false);
  };
  if (columns > 0) {
    const gridWidth = columns * slotSize;
    const gridX = Math.round(panelX + (panelWidth - gridWidth) / 2);
    for (let index = 0; index < containerSlotCount && index < containerRows * columns; index += 1) {
      const col = index % columns;
      const row = Math.floor(index / columns);
      drawSlot(index, gridX + col * slotSize, cursorY + row * slotSize);
    }
    cursorY += containerRows * slotSize;
    if (inventorySlots.length > 0) cursorY += 6;
  }
  if (inventorySlots.length > 0) {
    const gridWidth = 9 * slotSize;
    const gridX = Math.round(panelX + (panelWidth - gridWidth) / 2);
    for (let index = 0; index < inventorySlots.length; index += 1) {
      const col = index % 9;
      const row = Math.floor(index / 9);
      drawSlot(menu.inventoryStart + index, gridX + col * slotSize, cursorY + row * slotSize);
    }
    cursorY += Math.ceil(inventorySlots.length / 9) * slotSize;
    if (hotbarSlots.length > 0) cursorY += 4;
  }
  if (hotbarSlots.length > 0) {
    const gridX = Math.round(panelX + (panelWidth - 9 * slotSize) / 2);
    for (let index = 0; index < hotbarSlots.length; index += 1) {
      drawSlot(menu.hotbarStart + index, gridX + index * slotSize, cursorY);
    }
  }
}

function drawDebug(painter: HudPainter, lines: string[]): boolean {
  if (lines.length === 0) return false;
  const width = Math.max(...lines.map((line) => line.length * 6)) + 10;
  const height = lines.length * 9 + 6;
  painter.fillRect(3, 3, width, height, hexToRgba("#000000", 145));
  painter.fillRect(3, 3, width, 1, hexToRgba("#FFFFFF", 42));
  lines.forEach((line, index) => {
    painter.drawText(line, 8, 6 + index * 9, { shadow: true, maxLines: 1 });
  });
  return true;
}

/** Draw the packet-derived HUD onto a rendered RGBA frame in place. */
export function renderBotHud(
  frame: Frame,
  hud: BotHudState,
  options: HudRenderOptions = {},
  icons: ItemIconResolver = new ItemIconResolver(),
): HudRenderResult {
  const scale = chooseScale(frame.width);
  const painter = new HudPainter(frame, { scale, icons });
  const surfaces: string[] = [];

  if (options.showTitle !== false && drawTitle(painter, hud)) surfaces.push("title");
  if (options.showBossBars !== false && drawBossBars(painter, hud.bossBars)) {
    surfaces.push("bossBars");
  }
  if (options.showScoreboard !== false && drawScoreboard(painter, hud.scoreboard.sidebar)) {
    surfaces.push("scoreboard");
  }
  if (options.showEffects !== false && drawEffects(painter, hud.effects)) surfaces.push("effects");

  let hotbarTop = painter.height - 22;
  if (options.showHotbar !== false) {
    hotbarTop = drawHotbar(painter, hud).hotbarTop;
  }
  if (options.showActionBar !== false && hud.actionBar?.text) {
    painter.drawText(hud.actionBar.motd || hud.actionBar.text, painter.width / 2, hotbarTop - 55, {
      align: "center",
      maxWidth: painter.width - 16,
      maxLines: 2,
    });
    surfaces.push("actionBar");
  }
  if (options.showChat !== false && drawChat(painter, hud)) surfaces.push("chat");
  if (options.showTabList === true && drawTabList(painter, hud)) surfaces.push("tabList");
  if (options.showDebug === true && drawDebug(painter, options.debugLines ?? [])) {
    surfaces.push("debug");
  }

  const menuOpen = options.showMenu !== false && hud.menu !== null;
  if (menuOpen && hud.menu) {
    drawMenu(painter, hud.menu);
    surfaces.push("menu");
  }
  if (options.showCrosshair !== false && !menuOpen) {
    drawCrosshair(painter);
    surfaces.push("crosshair");
  }
  if (options.showHotbar !== false) surfaces.push("hotbar", "statusBars");
  return { surfaces, scale };
}

export { DEFAULT_TEXT_COLOR };
