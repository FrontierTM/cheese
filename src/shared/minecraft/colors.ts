import { COLORS, TextComponent } from "book-and-quill";

const LEGACY_COLOR_NAMES = [
  "black",
  "dark_blue",
  "dark_green",
  "dark_aqua",
  "dark_red",
  "dark_purple",
  "gold",
  "gray",
  "dark_gray",
  "blue",
  "green",
  "aqua",
  "red",
  "light_purple",
  "yellow",
  "white",
] as const;

export const MINECRAFT_COLORS: Record<string, string> = Object.fromEntries(
  LEGACY_COLOR_NAMES.map((name, index) => [index.toString(16), COLORS[name]]),
);

export const NAMED_MINECRAFT_COLORS: Record<string, string> = { ...COLORS };

export const DEFAULT_TEXT_COLOR = "#FFFFFF";
export const DEFAULT_TEXT_SHADOW_COLOR = "#3F3F3F";

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export function rgbToHex(red: number, green: number, blue: number): string {
  return `#${[red, green, blue]
    .map((channel) => clampByte(channel).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`;
}

/** Parse a named, hex, packed ARGB, or RGB array color. Returns null if invalid. */
export function tryNormalizeMinecraftColor(input: unknown): string | null {
  if (typeof input === "number" && Number.isFinite(input)) {
    const argb = input >>> 0;
    return `#${argb.toString(16).padStart(8, "0").slice(2).toUpperCase()}`;
  }
  if (Array.isArray(input) && input.length >= 3) {
    const channels = input.slice(0, 3).map((entry) => Number(entry));
    if (channels.every((entry) => Number.isFinite(entry))) {
      const normalized = channels.every((entry) => entry >= 0 && entry <= 1)
        ? channels.map((entry) => entry * 255)
        : channels;
      return rgbToHex(normalized[0]!, normalized[1]!, normalized[2]!);
    }
  }
  if (typeof input !== "string") return null;
  const raw = input.trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const named = NAMED_MINECRAFT_COLORS[lower];
  if (named) return named;
  if (/^§[0-9a-f]$/i.test(raw)) {
    const mapped = MINECRAFT_COLORS[raw[1]!.toLowerCase()];
    if (mapped) return mapped;
  }
  const hex = lower.startsWith("#")
    ? lower.slice(1)
    : lower.startsWith("0x")
      ? lower.slice(2)
      : null;
  if (hex === null) return null;
  if (/^[0-9a-f]{3}$/.test(hex)) {
    return `#${hex
      .split("")
      .map((part) => part + part)
      .join("")
      .toUpperCase()}`;
  }
  if (/^[0-9a-f]{6,8}$/.test(hex)) {
    // Packed colors may arrive as ARGB or AARRGGBB; the RGB channels are the
    // last six digits in both representations.
    return `#${hex.slice(-6).toUpperCase()}`;
  }
  return null;
}

/** Normalize a named, hex, packed ARGB, or RGB array Minecraft color to `#RRGGBB`. */
export function normalizeMinecraftColor(input: unknown, fallback = DEFAULT_TEXT_COLOR): string {
  return tryNormalizeMinecraftColor(input) ?? fallback;
}

/** Convert a Minecraft color to an RGBA byte tuple using the shared text library's color parser. */
export function hexToRgba(hex: string, alpha = 255): [number, number, number, number] {
  const normalized = tryNormalizeMinecraftColor(hex) ?? DEFAULT_TEXT_COLOR;
  const { r, g, b } = TextComponent.getColor(normalized).toRgb();
  return [r, g, b, alpha];
}

/** Darken a Minecraft color, matching vanilla's 25%-brightness text shadow. */
export function darkenMinecraftColor(hex: string, factor = 0.25): string {
  const [r, g, b] = hexToRgba(hex);
  return rgbToHex(r * factor, g * factor, b * factor);
}
