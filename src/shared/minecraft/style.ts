import { DEFAULT_TEXT_COLOR } from "./colors";
import type { MinecraftTextRun, MinecraftTextStyle } from "./textTypes";

export function defaultTextStyle(overrides: Partial<MinecraftTextStyle> = {}): MinecraftTextStyle {
  return {
    color: DEFAULT_TEXT_COLOR,
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    obfuscated: false,
    ...overrides,
  };
}

export function sameTextStyle(left: MinecraftTextStyle, right: MinecraftTextStyle): boolean {
  return (
    left.color === right.color &&
    left.bold === right.bold &&
    left.italic === right.italic &&
    left.underline === right.underline &&
    left.strike === right.strike &&
    left.obfuscated === right.obfuscated &&
    (left.shadowColor ?? null) === (right.shadowColor ?? null)
  );
}

export function toBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    if (lower === "true" || lower === "1") return true;
    if (lower === "false" || lower === "0") return false;
  }
  return undefined;
}

export function appendTextRun(target: MinecraftTextRun[], run: MinecraftTextRun): void {
  if (!run.text) return;
  const previous = target[target.length - 1];
  if (previous && sameTextStyle(previous.style, run.style)) {
    previous.text += run.text;
  } else {
    target.push({ text: run.text, style: { ...run.style } });
  }
}

export function appendTextRuns(
  target: MinecraftTextRun[],
  runs: readonly MinecraftTextRun[],
): void {
  for (const run of runs) appendTextRun(target, run);
}
