/**
 * Shared text/rendering primitives for Minecraft's rich text components.
 * These types are intentionally free of Node and DOM dependencies so the
 * packet preview (renderer), software HUD (main), and tests all share them.
 */

export interface MinecraftTextStyle {
  /** Canonical `#RRGGBB` color. */
  color: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  obfuscated: boolean;
  /** Optional `#RRGGBB` override for the drop shadow (1.21.4+ shadow_color). */
  shadowColor?: string;
}

export interface MinecraftTextRun {
  text: string;
  style: MinecraftTextStyle;
}

export type MinecraftStyledLine = MinecraftTextRun[];

/** Modern multi-stop color gradient (MiniMessage/Adventure-compatible). */
export interface MinecraftTextGradient {
  /** Canonical `#RRGGBB` stops in gradient order. */
  colors: string[];
  /** Optional phase in [-1, 1]; negative values reverse the stop order. */
  phase?: number;
}
