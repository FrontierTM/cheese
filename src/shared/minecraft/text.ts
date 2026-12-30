import {
  type Color,
  resolveComponent,
  type TextComponentStyle,
  type TextElement,
  wrapText,
} from "book-and-quill";
import { Buffer as NodeBuffer } from "buffer";
import {
  DEFAULT_TEXT_COLOR,
  DEFAULT_TEXT_SHADOW_COLOR,
  MINECRAFT_COLORS,
  normalizeMinecraftColor,
  tryNormalizeMinecraftColor,
} from "./colors";
import { codePointWidth, measureRunsWidth } from "./fontMetrics";
import { applyTextGradient, parseTextGradient } from "./gradient";
import { parseLegacyRunsCore } from "./legacy";
import { parseMiniMessageIfPresent } from "./miniMessage";
import { isNbtTag, simplifyNbtValue } from "./nbt";
import { appendTextRun, appendTextRuns, defaultTextStyle, sameTextStyle, toBoolean } from "./style";
import type {
  MinecraftStyledLine,
  MinecraftTextGradient,
  MinecraftTextRun,
  MinecraftTextStyle,
} from "./textTypes";

// book-and-quill (via generic-stream's UnicodeString) expects Node's Buffer
// global. Install the browser Buffer polyfill so component resolution keeps
// its styles in the renderer instead of falling back to plain text.
const globalScope = globalThis as unknown as { Buffer?: unknown };
function ensureBufferGlobal(): void {
  if (typeof globalScope.Buffer === "undefined") {
    globalScope.Buffer = NodeBuffer;
  }
}
ensureBufferGlobal();

/**
 * Parse formatted text, including legacy § codes (§x/§#RRGGBB/&#RRGGBB) and
 * modern MiniMessage tags such as <gradient:#FF0000:#0000FF>text</gradient>.
 */
export function parseLegacyRuns(
  input: string,
  baseStyle: MinecraftTextStyle = defaultTextStyle(),
): MinecraftTextRun[] {
  if (input.includes("<")) {
    const miniMessage = parseMiniMessageIfPresent(input, baseStyle);
    if (miniMessage) return miniMessage;
  }
  return parseLegacyRunsCore(input, baseStyle);
}

function unwrapOptionalWrapper(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if (typeof record.present === "boolean") return record.present ? record.value : null;
  return value;
}

function normalizeComponentColor(value: unknown): unknown {
  if (typeof value === "number" || Array.isArray(value)) {
    return normalizeMinecraftColor(value, DEFAULT_TEXT_COLOR);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? (tryNormalizeMinecraftColor(trimmed) ?? trimmed) : value;
  }
  return value;
}

function normalizeComponentObject(
  input: Record<string, unknown>,
  depth: number,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  let gradient: MinecraftTextGradient | null = null;
  for (const [key, rawValue] of Object.entries(input)) {
    if (rawValue === undefined || rawValue === null) {
      if (key === "extra" || key === "with") continue;
      result[key] = rawValue;
      continue;
    }
    const value = simplifyNbtValue(rawValue);
    if (key === "" && (typeof value === "string" || typeof value === "number")) {
      result.text = String(value);
      continue;
    }
    if (key === "extra" || key === "with") {
      if (Array.isArray(value)) {
        result[key] = value
          .map((entry) => normalizeComponentInput(entry, depth + 1))
          .filter((entry) => entry !== "");
      } else if (value !== null && value !== undefined) {
        result[key] = [normalizeComponentInput(value, depth + 1)];
      }
      continue;
    }
    if (key === "separator") {
      result[key] = normalizeComponentInput(value, depth + 1);
      continue;
    }
    if (key === "color") {
      const parsedGradient = parseTextGradient(value);
      if (parsedGradient) gradient = parsedGradient;
      else result.color = normalizeComponentColor(value);
      continue;
    }
    if (key === "gradient") {
      const parsedGradient = parseTextGradient(value);
      if (parsedGradient) gradient = parsedGradient;
      continue;
    }
    if (key === "shadow_color") {
      result.shadow_color = normalizeComponentColor(value);
      continue;
    }
    if (
      key === "bold" ||
      key === "italic" ||
      key === "underlined" ||
      key === "strikethrough" ||
      key === "obfuscated"
    ) {
      const parsed = toBoolean(value);
      if (parsed !== undefined) result[key] = parsed;
      continue;
    }
    if (key === "text") {
      result.text = typeof value === "string" || typeof value === "number" ? String(value) : value;
      continue;
    }
    result[key] = value;
  }
  if (gradient) result.color = gradient;
  return result;
}

/**
 * Normalize any version's text-component representation (JSON strings, plain
 * strings, component objects, legacy ChatMessage wrappers, anonymous NBT tags,
 * option wrappers, and 1.21.5+ NBT compounds) into book-and-quill's TextElement.
 */
function normalizeComponentInput(input: unknown, depth = 0): unknown {
  if (depth > 32) return "";
  const unwrapped = unwrapOptionalWrapper(input);
  if (unwrapped === null || unwrapped === undefined) return "";
  if (isNbtTag(unwrapped)) return normalizeComponentInput(simplifyNbtValue(unwrapped), depth + 1);
  if (Array.isArray(unwrapped)) {
    // Wrap arrays in an `extra` object: book-and-quill inherits the first
    // sibling's style across a bare array, which is not vanilla behavior.
    return {
      extra: unwrapped
        .map((entry) => normalizeComponentInput(entry, depth + 1))
        .filter((entry) => entry !== ""),
    };
  }
  if (typeof unwrapped === "string") {
    const trimmed = unwrapped.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (parsed && typeof parsed === "object") {
          return normalizeComponentInput(parsed, depth + 1);
        }
      } catch {
        // Not strict JSON; keep as literal text (legacy SNBT is rare in packets).
      }
    }
    if (trimmed.startsWith('"')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (typeof parsed === "string") return parsed;
      } catch {
        // Literal text that happens to start with a quote.
      }
    }
    return unwrapped;
  }
  if (typeof unwrapped === "number" || typeof unwrapped === "boolean") {
    return String(unwrapped);
  }
  if (typeof unwrapped === "object") {
    const record = unwrapped as Record<string, unknown>;
    // prismarine-chat / Mineflayer message instances expose .json.
    if (record.json && typeof record.json === "object" && !Array.isArray(record.json)) {
      return normalizeComponentInput(record.json, depth + 1);
    }
    if (typeof record.toMotd === "function") {
      try {
        return String((record.toMotd as () => unknown).call(record));
      } catch {
        // Fall through to structural parsing.
      }
    }
    if (
      typeof record.toString === "function" &&
      record.toString !== Object.prototype.toString &&
      !("text" in record) &&
      !("translate" in record) &&
      !("extra" in record)
    ) {
      return String(record);
    }
    return normalizeComponentObject(record, depth);
  }
  return String(unwrapped);
}

const DEFAULT_TRANSLATIONS: Record<string, string> = {
  "chat.type.text": "<%s> %s",
  "chat.type.text.narrate": "%s says %s",
  "chat.type.announcement": "[%s] %s",
  "chat.type.emote": "* %s %s",
  "chat.type.admin": "[%s: %s]",
  "chat.type.advancement.task": "%s has made the advancement %s",
  "chat.type.advancement.challenge": "%s has completed the challenge %s",
  "chat.type.advancement.goal": "%s has reached the goal %s",
  "chat.type.team.text": "%s <%s> %s",
  "chat.type.team.sent": "-> %s <%s> %s",
  "chat.type.team.incoming": "%s <%s> %s",
  "chat.square_brackets": "[%s]",
  "commands.message.display.incoming": "%s whispers to you: %s",
  "commands.message.display.outgoing": "You whisper to %s: %s",
  "commands.message.display.incoming.narrate": "%s whispers to you: %s",
  "commands.message.display.outgoing.narrate": "You whisper to %s: %s",
  "chat.type.mychat": "<%s> %s",
  "multiplayer.player.joined": "%s joined the game",
  "multiplayer.player.joined.renamed": "%s (formerly known as %s) joined the game",
  "multiplayer.player.left": "%s left the game",
  "multiplayer.player.changed_hostname": "%s has changed their hostname to %s",
  "multiplayer.disconnect.kicked": "Kicked by an operator",
  "multiplayer.disconnect.banned": "You are banned from this server.",
  "multiplayer.disconnect.not_whitelisted": "You are not white-listed on this server!",
  "multiplayer.disconnect.server_full": "The server is full!",
  "multiplayer.disconnect.server_shutdown": "Server closed",
  "multiplayer.disconnect.outdated_client": "Outdated client! Please use %s",
  "multiplayer.disconnect.outdated_server": "Outdated server! I'm still on %s",
  "multiplayer.disconnect.duplicate_login": "You logged in from another location",
  "multiplayer.disconnect.idling": "You have been idle for too long!",
  "multiplayer.disconnect.expired_public_key": "Expired profile public key.",
  "multiplayer.disconnect.invalid_public_key_signature":
    "Invalid signature for profile public key.",
  "disconnect.timeout": "Timed out",
  "disconnect.endOfStream": "End of stream",
  "disconnect.genericReason": "%s",
  "disconnect.closed": "Connection closed",
  "disconnect.kicked": "Kicked by an operator",
  "disconnect.spam": "Kicked for spamming",
  "death.attack.generic": "%s died",
  "death.attack.player": "%s was slain by %s",
  "death.attack.player.item": "%s was slain by %s using %s",
  "death.attack.mob": "%s was slain by %s",
  "death.attack.mob.item": "%s was slain by %s using %s",
  "death.attack.arrow": "%s was shot by %s",
  "death.attack.arrow.item": "%s was shot by %s using %s",
  "death.attack.fall": "%s hit the ground too hard",
  "death.attack.drown": "%s drowned",
  "death.attack.lava": "%s tried to swim in lava",
  "death.attack.fire": "%s went up in flames",
  "death.attack.explosion": "%s blew up",
  "death.attack.magic": "%s was killed by magic",
  "death.attack.starve": "%s starved to death",
  "death.attack.outOfWorld": "%s fell out of the world",
  "death.attack.cactus": "%s was pricked to death",
  "death.attack.freeze": "%s froze to death",
  "death.attack.sonic_boom": "%s was obliterated by a sonically-charged shriek",
  "death.attack.wither": "%s withered away",
  "death.attack.inFire": "%s went up in flames",
  "death.attack.onFire": "%s burned to death",
  "death.attack.lightningBolt": "%s was struck by lightning",
  "death.attack.inWall": "%s suffocated in a wall",
  "death.attack.cramming": "%s was squished too much",
  "gui.ok": "OK",
  "gui.yes": "Yes",
  "gui.no": "No",
  "gui.cancel": "Cancel",
  "gui.back": "Back",
  "gui.done": "Done",
  "gui.proceed": "Proceed",
  "gui.continue": "Continue",
  "gui.toTitle": "Back to Title Screen",
  "gui.toMenu": "Back to Server List",
  "menu.disconnect": "Disconnect",
  "menu.returnToGame": "Back to Game",
  "dialog.notice.title": "Notice",
  "dialog.confirmation.title": "Confirm",
  "dialog.multi_action.title": "Choose an Action",
  "dialog.server_links.title": "Server Links",
  "dialog.dialog_list.title": "Dialogs",
  "key.jump": "Jump",
  "key.sneak": "Sneak",
  "key.sprint": "Sprint",
  "key.attack": "Attack/Destroy",
  "key.use": "Use Item/Place Block",
  "key.inventory": "Open/Close Inventory",
  "key.drop": "Drop Selected Item",
  "key.chat": "Open Chat",
  "key.command": "Open Command",
  "key.playerlist": "List Players",
  "key.advancements": "Advancements",
  "key.socialInteractions": "Social Interactions",
  "key.screenshot": "Screenshot",
  "key.togglePerspective": "Toggle Perspective",
  "key.fullscreen": "Toggle Fullscreen",
  "item.minecraft.diamond": "Diamond",
  "item.minecraft.emerald": "Emerald",
  "item.minecraft.gold_ingot": "Gold Ingot",
  "item.minecraft.iron_ingot": "Iron Ingot",
  "item.minecraft.netherite_ingot": "Netherite Ingot",
  "item.minecraft.book": "Book",
  "item.minecraft.written_book": "Written Book",
  "item.minecraft.map": "Map",
  "item.minecraft.compass": "Compass",
  "item.minecraft.clock": "Clock",
  "item.minecraft.ender_pearl": "Ender Pearl",
  "item.minecraft.golden_apple": "Golden Apple",
  "item.minecraft.diamond_sword": "Diamond Sword",
  "item.minecraft.diamond_pickaxe": "Diamond Pickaxe",
  "item.minecraft.diamond_axe": "Diamond Axe",
  "item.minecraft.diamond_shovel": "Diamond Shovel",
  "item.minecraft.diamond_helmet": "Diamond Helmet",
  "item.minecraft.diamond_chestplate": "Diamond Chestplate",
  "item.minecraft.diamond_leggings": "Diamond Leggings",
  "item.minecraft.diamond_boots": "Diamond Boots",
  "block.minecraft.chest": "Chest",
  "block.minecraft.crafting_table": "Crafting Table",
  "block.minecraft.furnace": "Furnace",
  "block.minecraft.anvil": "Anvil",
  "block.minecraft.hopper": "Hopper",
  "block.minecraft.dispenser": "Dispenser",
  "block.minecraft.dropper": "Dropper",
  "block.minecraft.beacon": "Beacon",
  "block.minecraft.enchanting_table": "Enchanting Table",
  "block.minecraft.brewing_stand": "Brewing Stand",
  "block.minecraft.shulker_box": "Shulker Box",
  "container.chest": "Chest",
  "container.inventory": "Inventory",
  "container.crafting": "Crafting",
  "container.furnace": "Furnace",
  "container.anvil": "Anvil",
  "container.hopper": "Item Hopper",
  "container.dispenser": "Dispenser",
  "container.dropper": "Dropper",
  "container.beacon": "Beacon",
  "container.enchant": "Enchant",
  "container.brewing": "Brewing Stand",
  "container.shulkerBox": "Shulker Box",
  "container.enderchest": "Ender Chest",
  "container.generic": "Container",
  "container.cart": "Minecart",
  "container.horse": "Horse",
  "container.villager": "Villager",
  "container.lectern": "Lectern",
  "container.smithing": "Smithing Table",
  "container.grindstone_title": "Repair & Disenchant",
  "container.stonecutter": "Stonecutter",
  "container.cartography_table": "Cartography Table",
  "container.loom": "Loom",
  "container.upgrade": "Upgrade Gear",
};

export function translateMinecraftKey(key: string): string | undefined {
  return DEFAULT_TRANSLATIONS[key];
}

interface ResolvedComponentStyle {
  style: MinecraftTextStyle;
  gradient?: MinecraftTextGradient;
}

function resolveStyle(
  raw: TextComponentStyle | undefined,
  base: MinecraftTextStyle,
  gradientCache: WeakMap<object, MinecraftTextGradient>,
): ResolvedComponentStyle {
  let color = base.color;
  let gradient: MinecraftTextGradient | undefined;
  const rawColor = raw?.color as unknown;
  if (rawColor !== undefined) {
    if (typeof rawColor === "object" && rawColor !== null) {
      const key = rawColor as object;
      let cached = gradientCache.get(key);
      if (!cached) {
        const parsed = parseTextGradient(rawColor);
        if (parsed) {
          gradientCache.set(key, parsed);
          cached = parsed;
        }
      }
      if (cached) {
        gradient = cached;
        color = cached.colors[0] ?? base.color;
      } else {
        color = normalizeMinecraftColor(rawColor, base.color);
      }
    } else {
      color = normalizeMinecraftColor(rawColor, base.color);
    }
  }
  const style: MinecraftTextStyle = {
    color,
    bold: raw?.bold ?? base.bold,
    italic: raw?.italic ?? base.italic,
    underline: raw?.underlined ?? base.underline,
    strike: raw?.strikethrough ?? base.strike,
    obfuscated: raw?.obfuscated ?? base.obfuscated,
    ...(raw?.shadow_color !== undefined
      ? { shadowColor: normalizeMinecraftColor(raw.shadow_color, DEFAULT_TEXT_SHADOW_COLOR) }
      : base.shadowColor !== undefined
        ? { shadowColor: base.shadowColor }
        : {}),
  };
  return gradient ? { style, gradient } : { style };
}

function flattenComponentFallback(input: unknown, depth = 0): string {
  if (depth > 24 || input === null || input === undefined) return "";
  if (typeof input === "string" || typeof input === "number" || typeof input === "boolean") {
    return String(input);
  }
  if (Array.isArray(input))
    return input.map((entry) => flattenComponentFallback(entry, depth + 1)).join("");
  if (typeof input !== "object") return "";
  const record = input as Record<string, unknown>;
  if (typeof record.text === "string" || typeof record.text === "number") {
    let text = String(record.text);
    if (Array.isArray(record.extra)) {
      text += record.extra.map((entry) => flattenComponentFallback(entry, depth + 1)).join("");
    }
    return text;
  }
  if (typeof record.translate === "string") {
    const template =
      (typeof record.fallback === "string" ? record.fallback : undefined) ??
      translateMinecraftKey(record.translate) ??
      record.translate;
    const args = Array.isArray(record.with)
      ? record.with.map((entry) => flattenComponentFallback(entry, depth + 1))
      : [];
    let argIndex = 0;
    let output = template.replace(/%(?:(\d+)\$)?s|%%/g, (match, position) => {
      if (match === "%%") return "%";
      const index = position ? Number(position) - 1 : argIndex++;
      return args[index] ?? match;
    });
    if (Array.isArray(record.extra)) {
      output += record.extra.map((entry) => flattenComponentFallback(entry, depth + 1)).join("");
    }
    return output;
  }
  if (typeof record.selector === "string") return record.selector;
  if (typeof record.keybind === "string") {
    return translateMinecraftKey(record.keybind) ?? record.keybind;
  }
  if (record.score && typeof record.score === "object") {
    const score = record.score as Record<string, unknown>;
    return `<score:${String(score.name ?? "")}:${String(score.objective ?? "")}>`;
  }
  if (Array.isArray(record.extra)) {
    return record.extra.map((entry) => flattenComponentFallback(entry, depth + 1)).join("");
  }
  return "";
}

/**
 * Convert any supported Minecraft text-component representation into styled
 * runs. Uses book-and-quill for component resolution (translations, modern
 * click/hover keys, color formats) and the shared legacy parser for § codes.
 */
export function parseTextComponent(
  input: unknown,
  options: {
    baseStyle?: MinecraftTextStyle;
    translate?: (key: string) => string | undefined;
  } = {},
): MinecraftTextRun[] {
  ensureBufferGlobal();
  const baseStyle = options.baseStyle ?? defaultTextStyle();
  const normalized = normalizeComponentInput(input);
  if (normalized === "" || normalized === null || normalized === undefined) return [];

  let segments: Array<{ text: string; style: TextComponentStyle }>;
  try {
    const resolved = resolveComponent(normalized as TextElement, {
      translate: options.translate ?? translateMinecraftKey,
    });
    segments = resolved.map((segment) => ({
      text: segment.text.toString(),
      style: segment.style ?? {},
    }));
  } catch {
    const plain = flattenComponentFallback(normalized);
    return parseLegacyRuns(plain, baseStyle);
  }

  const runs: MinecraftTextRun[] = [];
  const gradientCache = new WeakMap<object, MinecraftTextGradient>();
  let pendingGradient: {
    gradient: MinecraftTextGradient;
    cells: Array<{ char: string; style: MinecraftTextStyle }>;
  } | null = null;

  const flushGradient = () => {
    if (!pendingGradient) return;
    if (pendingGradient.cells.length > 0) {
      const grouped: MinecraftTextRun[] = [];
      for (const cell of pendingGradient.cells) {
        appendTextRun(grouped, { text: cell.char, style: cell.style });
      }
      appendTextRuns(runs, applyTextGradient(grouped, pendingGradient.gradient));
    }
    pendingGradient = null;
  };

  for (const segment of segments) {
    if (!segment.text) continue;
    const resolved = resolveStyle(segment.style, baseStyle, gradientCache);
    if (resolved.gradient) {
      if (pendingGradient && pendingGradient.gradient !== resolved.gradient) flushGradient();
      if (!pendingGradient) pendingGradient = { gradient: resolved.gradient, cells: [] };
      for (const run of parseLegacyRuns(segment.text, resolved.style)) {
        for (const char of run.text) {
          pendingGradient.cells.push({ char, style: run.style });
        }
      }
      continue;
    }
    flushGradient();
    appendTextRuns(runs, parseLegacyRuns(segment.text, resolved.style));
  }
  flushGradient();
  return runs;
}

export function runsToPlainText(runs: readonly MinecraftTextRun[]): string {
  return runs.map((run) => run.text).join("");
}

function styleToMotd(style: MinecraftTextStyle): string {
  let prefix = "§r";
  const colorCode = Object.entries(MINECRAFT_COLORS).find(
    ([, hex]) => hex.toUpperCase() === style.color.toUpperCase(),
  )?.[0];
  if (colorCode) prefix += `§${colorCode}`;
  else if (style.color.toUpperCase() !== DEFAULT_TEXT_COLOR) prefix += `§#${style.color.slice(1)}`;
  if (style.bold) prefix += "§l";
  if (style.italic) prefix += "§o";
  if (style.underline) prefix += "§n";
  if (style.strike) prefix += "§m";
  if (style.obfuscated) prefix += "§k";
  return prefix;
}

function isDefaultStyle(style: MinecraftTextStyle): boolean {
  return (
    style.color.toUpperCase() === DEFAULT_TEXT_COLOR &&
    !style.bold &&
    !style.italic &&
    !style.underline &&
    !style.strike &&
    !style.obfuscated
  );
}

/** Serialize styled runs back into legacy MOTD text for state/MCP consumers. */
export function runsToMotd(runs: readonly MinecraftTextRun[]): string {
  let output = "";
  let previous: MinecraftTextStyle | null = null;
  for (const run of runs) {
    if (!run.text) continue;
    if (!previous || !sameTextStyle(previous, run.style)) {
      if (isDefaultStyle(run.style)) {
        if (previous && !isDefaultStyle(previous)) output += "§r";
      } else {
        output += styleToMotd(run.style);
      }
      previous = run.style;
    }
    output += run.text;
  }
  return output;
}

export function splitRunsToLines(runs: readonly MinecraftTextRun[]): MinecraftStyledLine[] {
  if (runs.length === 0) return [];
  const lines: MinecraftStyledLine[] = [[]];
  for (const run of runs) {
    const parts = run.text.split("\n");
    for (let index = 0; index < parts.length; index += 1) {
      if (index > 0) lines.push([]);
      const part = parts[index] ?? "";
      if (part) appendTextRun(lines[lines.length - 1]!, { text: part, style: run.style });
    }
  }
  return lines;
}

/**
 * Wrap styled runs with vanilla's word-breaking behavior. Widths use the
 * shared Minecraft glyph metrics (including the bold pixel) unless a custom
 * provider is supplied.
 */
export function wrapStyledRuns(
  runs: readonly MinecraftTextRun[],
  maxWidth: number,
  options: {
    measure?: (codePoint: string, style: Pick<MinecraftTextStyle, "bold">) => number;
  } = {},
): MinecraftStyledLine[] {
  if (runs.length === 0) return [];
  ensureBufferGlobal();
  const widthOf =
    options.measure ??
    ((codePoint: string, style: Pick<MinecraftTextStyle, "bold">) =>
      codePointWidth(codePoint, style));
  const max = Math.max(1, Math.floor(maxWidth));
  let wrapped: ReturnType<typeof wrapText>;
  try {
    wrapped = wrapText(
      runs.map((run) => ({
        text: run.text,
        style: {
          color: run.style.color as Color,
          bold: run.style.bold,
          italic: run.style.italic,
          underlined: run.style.underline,
          strikethrough: run.style.strike,
          obfuscated: run.style.obfuscated,
          ...(run.style.shadowColor !== undefined ? { shadow_color: run.style.shadowColor } : {}),
        },
      })),
      max,
      (codePoint, style) => widthOf(codePoint, { bold: style.bold === true }),
    );
  } catch {
    // Extremely defensive fallback: preserve explicit line breaks only.
    return splitRunsToLines(runs);
  }
  return wrapped.lines.map((line) => {
    const result: MinecraftStyledLine = [];
    for (const segment of line.segments) {
      if (!segment.text) continue;
      const style: MinecraftTextStyle = {
        color: normalizeMinecraftColor(segment.style.color, DEFAULT_TEXT_COLOR),
        bold: segment.style.bold === true,
        italic: segment.style.italic === true,
        underline: segment.style.underlined === true,
        strike: segment.style.strikethrough === true,
        obfuscated: segment.style.obfuscated === true,
        ...(segment.style.shadow_color !== undefined
          ? {
              shadowColor: normalizeMinecraftColor(
                segment.style.shadow_color,
                DEFAULT_TEXT_SHADOW_COLOR,
              ),
            }
          : {}),
      };
      appendTextRun(result, { text: segment.text, style });
    }
    return result;
  });
}

export function runsWidth(runs: readonly MinecraftTextRun[], scale = 1): number {
  return measureRunsWidth(runs, scale);
}

export function linesWidth(lines: readonly MinecraftStyledLine[], scale = 1): number {
  return Math.max(0, ...lines.map((line) => measureRunsWidth(line, scale)));
}

/** Convert any component representation to MOTD and plain text. */
export function componentToTextAndMotd(
  input: unknown,
  options?: Parameters<typeof parseTextComponent>[1],
): { text: string; motd: string; runs: MinecraftTextRun[] } {
  const runs = parseTextComponent(input, options);
  return { text: runsToPlainText(runs), motd: runsToMotd(runs), runs };
}
