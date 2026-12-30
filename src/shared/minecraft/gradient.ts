import {
  DEFAULT_TEXT_COLOR,
  hexToRgba,
  NAMED_MINECRAFT_COLORS,
  normalizeMinecraftColor,
  rgbToHex,
  tryNormalizeMinecraftColor,
} from "./colors";
import { appendTextRun } from "./style";
import type { MinecraftTextGradient, MinecraftTextRun, MinecraftTextStyle } from "./textTypes";

function isRgbChannelArray(value: readonly unknown[]): boolean {
  return (
    (value.length === 3 || value.length === 4) &&
    value.every((entry) => typeof entry === "number" && Number.isFinite(entry))
  );
}

function normalizeStopList(input: unknown): string[] | null {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed.includes(":")) return null;
    const parts = trimmed.split(":");
    if (parts.length < 2) return null;
    const stops: string[] = [];
    for (const part of parts) {
      const stop = tryNormalizeMinecraftColor(part.trim());
      if (!stop) return null;
      stops.push(stop);
    }
    return stops;
  }
  if (!Array.isArray(input) || input.length < 2 || isRgbChannelArray(input)) return null;
  const stops: string[] = [];
  for (const entry of input) {
    const stop = tryNormalizeMinecraftColor(entry);
    if (!stop) return null;
    stops.push(stop);
  }
  return stops;
}

function normalizePhase(input: unknown): number {
  const value =
    typeof input === "number"
      ? input
      : typeof input === "string" && input.trim() !== ""
        ? Number(input)
        : 0;
  if (!Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Parse a structured gradient description. Accepted forms include
 * `{ gradient: [...] }`, `{ colors: [...] }`, color arrays, and CSS-like
 * `"#FF0000:#0000FF"` stop lists.
 */
export function parseTextGradient(input: unknown): MinecraftTextGradient | null {
  if (isRecord(input)) {
    if (input.gradient !== undefined) {
      const nested = input.gradient;
      if (isRecord(nested)) {
        const stops = normalizeStopList(nested.colors ?? nested.gradient ?? nested.stops);
        if (!stops) return null;
        const phase = normalizePhase(nested.phase ?? input.phase);
        return phase === 0 ? { colors: stops } : { colors: stops, phase };
      }
      const stops = normalizeStopList(nested);
      if (!stops) return null;
      const phase = normalizePhase(input.phase);
      return phase === 0 ? { colors: stops } : { colors: stops, phase };
    }
    const stops = normalizeStopList(input.colors ?? input.stops);
    if (!stops) return null;
    const phase = normalizePhase(input.phase);
    return phase === 0 ? { colors: stops } : { colors: stops, phase };
  }
  const stops = normalizeStopList(input);
  if (!stops) return null;
  return { colors: stops };
}

function lerpHexColors(from: string, to: string, factor: number): string {
  const clamped = Math.max(0, Math.min(1, factor));
  const start = hexToRgba(from);
  const end = hexToRgba(to);
  return rgbToHex(
    start[0] + clamped * (end[0] - start[0]),
    start[1] + clamped * (end[1] - start[1]),
    start[2] + clamped * (end[2] - start[2]),
  );
}

/**
 * Sample an Adventure/MiniMessage-style multi-stop gradient. The algorithm
 * matches MiniMessage's GradientTag (including negative phases reversing the
 * stop order and phase wrapping around the cycle).
 */
export function sampleTextGradient(
  colors: readonly string[],
  index: number,
  count: number,
  phase = 0,
): string {
  if (colors.length === 0) return DEFAULT_TEXT_COLOR;
  if (colors.length === 1) return colors[0]!;
  let stops = [...colors];
  let normalizedPhase = Number.isFinite(phase) ? Math.max(-1, Math.min(1, phase)) : 0;
  if (normalizedPhase < 0) {
    normalizedPhase = 1 + normalizedPhase;
    stops = stops.reverse();
  }
  const size = Math.max(1, count);
  const multiplier = size === 1 ? 0 : (stops.length - 1) / (size - 1);
  const shiftedPhase = normalizedPhase * (stops.length - 1);
  const position = index * multiplier + shiftedPhase;
  const lowUnclamped = Math.floor(position);
  const high = ((Math.ceil(position) % stops.length) + stops.length) % stops.length;
  const low = ((lowUnclamped % stops.length) + stops.length) % stops.length;
  const factor = position - lowUnclamped;
  return lerpHexColors(stops[low]!, stops[high]!, factor);
}

function hueToRgb(hue: number): [number, number, number] {
  const wrapped = ((hue % 1) + 1) % 1;
  const scaled = wrapped * 6;
  const sector = Math.floor(scaled);
  const fraction = scaled - sector;
  const x = 1 - Math.abs((scaled % 2) - 1);
  switch (sector % 6) {
    case 0:
      return [1, fraction, 0];
    case 1:
      return [x, 1, 0];
    case 2:
      return [0, 1, fraction];
    case 3:
      return [0, x, 1];
    case 4:
      return [fraction, 0, 1];
    default:
      return [1, 0, x];
  }
}

/** MiniMessage `<rainbow>` color at a character index. */
export function rainbowColor(index: number, count: number, phase = 0, reversed = false): string {
  const size = Math.max(1, count);
  const colorIndex = reversed ? Math.max(0, size - 1 - index) : index;
  const hue = (colorIndex / size + phase / 10) % 1;
  const [red, green, blue] = hueToRgb(hue);
  return rgbToHex(red * 255, green * 255, blue * 255);
}

function gradientCells(
  runs: readonly MinecraftTextRun[],
): Array<{ char: string; style: MinecraftTextStyle }> {
  const cells: Array<{ char: string; style: MinecraftTextStyle }> = [];
  for (const run of runs) {
    for (const char of run.text) {
      cells.push({ char, style: { ...run.style } });
    }
  }
  return cells;
}

/** Expand a gradient across runs, preserving decorations and explicit shadows. */
export function applyTextGradient(
  runs: readonly MinecraftTextRun[],
  gradient: MinecraftTextGradient,
): MinecraftTextRun[] {
  const cells = gradientCells(runs);
  const stops = gradient.colors.map((color) => normalizeMinecraftColor(color));
  if (stops.length === 0) return runs.map((run) => ({ text: run.text, style: { ...run.style } }));
  const result: MinecraftTextRun[] = [];
  for (let index = 0; index < cells.length; index += 1) {
    const cell = cells[index]!;
    const style: MinecraftTextStyle = {
      ...cell.style,
      color: sampleTextGradient(stops, index, cells.length, gradient.phase ?? 0),
    };
    appendTextRun(result, { text: cell.char, style });
  }
  return result;
}

/** Named/hex color token lookup used by MiniMessage tags. */
export function resolveNamedOrHexColor(token: string): string | null {
  const trimmed = token.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  const named = NAMED_MINECRAFT_COLORS[lower];
  if (named) return named;
  if (/^#[0-9a-f]{3,8}$/i.test(trimmed)) {
    return tryNormalizeMinecraftColor(trimmed);
  }
  return null;
}
