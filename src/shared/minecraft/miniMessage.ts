import { DEFAULT_TEXT_COLOR } from "./colors";
import { rainbowColor, resolveNamedOrHexColor, sampleTextGradient } from "./gradient";
import { parseLegacyRunsCore } from "./legacy";
import { appendTextRun, defaultTextStyle } from "./style";
import type { MinecraftTextRun, MinecraftTextStyle } from "./textTypes";

type DecorationKey = "bold" | "italic" | "underline" | "strike" | "obfuscated";

type ContainerAction =
  | { type: "gradient"; colors: string[]; phase: number }
  | { type: "rainbow"; phase: number; reversed: boolean }
  | { type: "color"; color: string }
  | { type: "decoration"; key: DecorationKey };

type LeafAction = { type: "newline" } | { type: "reset" };

type MiniAction = ContainerAction | LeafAction;

interface CloseMatcher {
  type: "color" | "gradient" | "rainbow" | "decoration";
  key?: DecorationKey;
}

type MiniNode =
  | { kind: "text"; text: string }
  | { kind: "tag"; action: ContainerAction; children: MiniNode[] }
  | { kind: "leaf"; action: LeafAction };

interface ParsedTag {
  closing: boolean;
  selfClosing: boolean;
  name: string;
  args: string[];
}

interface EvalState {
  style: MinecraftTextStyle;
  colorLocked: boolean;
}

interface EvalCell {
  char: string;
  style: MinecraftTextStyle;
  colorLocked: boolean;
}

const DECORATION_ALIASES: Record<string, DecorationKey> = {
  bold: "bold",
  b: "bold",
  italic: "italic",
  i: "italic",
  em: "italic",
  underlined: "underline",
  underline: "underline",
  u: "underline",
  strikethrough: "strike",
  st: "strike",
  obfuscated: "obfuscated",
  obf: "obfuscated",
};

function parseGradientArgs(args: string[]): { colors: string[]; phase: number } | null {
  const colors: string[] = [];
  let phase = 0;
  for (let index = 0; index < args.length; index += 1) {
    const raw = args[index]!;
    const color = resolveNamedOrHexColor(raw);
    if (color) {
      colors.push(color);
      continue;
    }
    if (index === args.length - 1) {
      const text = raw.trim();
      if (text && Number.isFinite(Number(text))) {
        const value = Number(text);
        if (value >= -1 && value <= 1) {
          phase = value;
          break;
        }
      }
    }
    return null;
  }
  if (colors.length === 0) colors.push(DEFAULT_TEXT_COLOR, "#000000");
  if (colors.length < 2) return null;
  return { colors, phase };
}

function parseRainbowArgs(args: string[]): { reversed: boolean; phase: number } | null {
  if (args.length === 0) return { reversed: false, phase: 0 };
  if (args.length > 1) return null;
  let raw = args[0]!.trim();
  let reversed = false;
  if (raw.startsWith("!")) {
    reversed = true;
    raw = raw.slice(1);
  }
  if (!raw) return { reversed, phase: 0 };
  if (!/^[+-]?\d+$/.test(raw)) return null;
  return { reversed, phase: Number.parseInt(raw, 10) };
}

function parseOpeningTag(name: string, args: string[]): MiniAction | null {
  const lower = name.toLowerCase();
  if (lower === "gradient") {
    if (args.length === 0)
      return { type: "gradient", colors: [DEFAULT_TEXT_COLOR, "#000000"], phase: 0 };
    const gradient = parseGradientArgs(args);
    return gradient ? { type: "gradient", ...gradient } : null;
  }
  if (lower === "rainbow") {
    const rainbow = parseRainbowArgs(args);
    return rainbow ? { type: "rainbow", ...rainbow } : null;
  }
  if (lower === "color") {
    if (args.length !== 1) return null;
    const color = resolveNamedOrHexColor(args[0]!);
    return color ? { type: "color", color } : null;
  }
  const decoration = DECORATION_ALIASES[lower];
  if (decoration && args.length === 0) return { type: "decoration", key: decoration };
  if ((lower === "newline" || lower === "br") && args.length === 0) return { type: "newline" };
  if (lower === "reset" && args.length === 0) return { type: "reset" };
  if (args.length === 0) {
    const color = resolveNamedOrHexColor(name);
    if (color) return { type: "color", color };
  }
  return null;
}

function parseClosingTag(name: string): CloseMatcher | null {
  const lower = name.toLowerCase();
  if (lower === "gradient") return { type: "gradient" };
  if (lower === "rainbow") return { type: "rainbow" };
  const decoration = DECORATION_ALIASES[lower];
  if (decoration) return { type: "decoration", key: decoration };
  if (lower === "color" || resolveNamedOrHexColor(name)) return { type: "color" };
  return null;
}

function matcherForAction(action: ContainerAction): CloseMatcher {
  if (action.type === "decoration") return { type: "decoration", key: action.key };
  return { type: action.type };
}

function matcherMatches(open: CloseMatcher, close: CloseMatcher): boolean {
  if (open.type !== close.type) return false;
  if (open.type === "decoration") return open.key === close.key;
  return true;
}

function parseTag(raw: string): ParsedTag | null {
  if (!raw || /[\s<>]/.test(raw)) return null;
  let body = raw;
  let closing = false;
  if (body.startsWith("/")) {
    closing = true;
    body = body.slice(1);
  }
  let selfClosing = false;
  if (!closing && body.endsWith("/")) {
    selfClosing = true;
    body = body.slice(0, -1);
  }
  if (!body) return null;
  const parts = body.split(":");
  const name = parts[0]!;
  if (!name) return null;
  return { closing, selfClosing, name, args: parts.slice(1) };
}

function textCells(text: string, state: EvalState): EvalCell[] {
  const runs = parseLegacyRunsCore(text, state.style);
  const cells: EvalCell[] = [];
  for (const run of runs) {
    const legacyColored = run.style.color !== state.style.color;
    for (const char of run.text) {
      cells.push({
        char,
        style: { ...run.style },
        colorLocked: state.colorLocked || legacyColored,
      });
    }
  }
  return cells;
}

function applyGradientCells(cells: EvalCell[], colors: readonly string[], phase: number): void {
  const total = cells.length;
  for (let index = 0; index < total; index += 1) {
    const cell = cells[index]!;
    if (cell.colorLocked) continue;
    cell.style = {
      ...cell.style,
      color: sampleTextGradient(colors, index, total, phase),
    };
    cell.colorLocked = true;
  }
}

function applyRainbowCells(cells: EvalCell[], phase: number, reversed: boolean): void {
  const total = cells.length;
  for (let index = 0; index < total; index += 1) {
    const cell = cells[index]!;
    if (cell.colorLocked) continue;
    cell.style = {
      ...cell.style,
      color: rainbowColor(index, total, phase, reversed),
    };
    cell.colorLocked = true;
  }
}

function evaluateNodes(nodes: readonly MiniNode[], state: EvalState): EvalCell[] {
  const out: EvalCell[] = [];
  for (const node of nodes) {
    if (node.kind === "text") {
      out.push(...textCells(node.text, state));
      continue;
    }
    if (node.kind === "leaf") {
      if (node.action.type === "newline") {
        out.push({ char: "\n", style: { ...state.style }, colorLocked: state.colorLocked });
      } else {
        state.style = defaultTextStyle();
        state.colorLocked = true;
      }
      continue;
    }
    const action = node.action;
    if (action.type === "gradient") {
      const childState: EvalState = { style: { ...state.style }, colorLocked: false };
      const cells = evaluateNodes(node.children, childState);
      applyGradientCells(cells, action.colors, action.phase);
      out.push(...cells);
      continue;
    }
    if (action.type === "rainbow") {
      const childState: EvalState = { style: { ...state.style }, colorLocked: false };
      const cells = evaluateNodes(node.children, childState);
      applyRainbowCells(cells, action.phase, action.reversed);
      out.push(...cells);
      continue;
    }
    if (action.type === "color") {
      const childState: EvalState = {
        style: { ...state.style, color: action.color },
        colorLocked: true,
      };
      out.push(...evaluateNodes(node.children, childState));
      continue;
    }
    const style = { ...state.style };
    if (action.key === "bold") style.bold = true;
    else if (action.key === "italic") style.italic = true;
    else if (action.key === "underline") style.underline = true;
    else if (action.key === "strike") style.strike = true;
    else style.obfuscated = true;
    const childState: EvalState = { style, colorLocked: state.colorLocked };
    out.push(...evaluateNodes(node.children, childState));
  }
  return out;
}

/**
 * Parse MiniMessage-style markup, returning null when the input contains no
 * recognized tags (so callers can keep the fast legacy path). Supports scoped
 * colors (#RRGGBB and named), decorations, reset/newline, and the standard
 * gradient, rainbow, and transition-adjacent color tags.
 */
export function parseMiniMessageIfPresent(
  input: string,
  baseStyle: MinecraftTextStyle = defaultTextStyle(),
): MinecraftTextRun[] | null {
  if (!input.includes("<")) return null;
  const root: MiniNode[] = [];
  const stack: Array<{ children: MiniNode[]; matcher: CloseMatcher | null }> = [
    { children: root, matcher: null },
  ];
  let buffer = "";
  let sawTag = false;

  const currentChildren = (): MiniNode[] => stack[stack.length - 1]!.children;
  const flush = () => {
    if (!buffer) return;
    currentChildren().push({ kind: "text", text: buffer });
    buffer = "";
  };

  let index = 0;
  while (index < input.length) {
    const char = input[index]!;
    if (char === "\\" && input[index + 1] === "<") {
      buffer += "<";
      index += 2;
      continue;
    }
    if (char !== "<") {
      buffer += char;
      index += 1;
      continue;
    }
    const end = input.indexOf(">", index + 1);
    if (end === -1) {
      buffer += char;
      index += 1;
      continue;
    }
    const parsed = parseTag(input.slice(index + 1, end));
    if (!parsed) {
      buffer += char;
      index += 1;
      continue;
    }
    if (parsed.closing) {
      const matcher = parseClosingTag(parsed.name);
      if (!matcher) {
        buffer += char;
        index += 1;
        continue;
      }
      let matchIndex = -1;
      for (let depth = stack.length - 1; depth >= 1; depth -= 1) {
        const scopeMatcher = stack[depth]!.matcher;
        if (scopeMatcher && matcherMatches(scopeMatcher, matcher)) {
          matchIndex = depth;
          break;
        }
      }
      if (matchIndex === -1) {
        buffer += char;
        index += 1;
        continue;
      }
      sawTag = true;
      flush();
      stack.length = matchIndex;
      index = end + 1;
      continue;
    }
    const action = parseOpeningTag(parsed.name, parsed.args);
    if (!action) {
      buffer += char;
      index += 1;
      continue;
    }
    sawTag = true;
    flush();
    if (action.type === "newline" || action.type === "reset") {
      currentChildren().push({ kind: "leaf", action });
      index = end + 1;
      continue;
    }
    const node: Extract<MiniNode, { kind: "tag" }> = {
      kind: "tag",
      action,
      children: [],
    };
    currentChildren().push(node);
    if (!parsed.selfClosing) {
      stack.push({ children: node.children, matcher: matcherForAction(action) });
    }
    index = end + 1;
  }
  if (!sawTag) return null;
  flush();

  const cells = evaluateNodes(root, { style: { ...baseStyle }, colorLocked: false });
  const runs: MinecraftTextRun[] = [];
  for (const cell of cells) {
    appendTextRun(runs, { text: cell.char, style: cell.style });
  }
  return runs;
}
