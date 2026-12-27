import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord } from "@shared/validation/guards";
import writeFileAtomic from "write-file-atomic";

export const DEFAULT_WINDOW_WIDTH = 1320;
export const DEFAULT_WINDOW_HEIGHT = 860;
export const MIN_WINDOW_WIDTH = 760;
export const MIN_WINDOW_HEIGHT = 560;
const MAX_WINDOW_DIMENSION = 16_384;
const MAX_COORDINATE = 100_000;

/** Persisted main-window bounds and maximized state (in logical screen pixels). */
export interface WindowState {
  x: number | null;
  y: number | null;
  width: number;
  height: number;
  maximized: boolean;
}

export interface WindowFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowDisplay {
  bounds: WindowFrame;
  workArea: WindowFrame;
  isPrimary?: boolean;
}

export interface ResolvedWindowFrame {
  /** Frame passed to BrowserWindow, already clamped to a visible work area. */
  frame: WindowFrame;
  maximized: boolean;
}

export function defaultWindowState(): WindowState {
  return {
    x: null,
    y: null,
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    maximized: false,
  };
}

function within(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

/** Coerce persisted or untrusted window state to safe bounds. */
export function sanitizeWindowState(value: unknown): WindowState {
  if (!isRecord(value)) return defaultWindowState();
  const width = within(value.width, MIN_WINDOW_WIDTH, MAX_WINDOW_DIMENSION)
    ? Math.round(value.width)
    : DEFAULT_WINDOW_WIDTH;
  const height = within(value.height, MIN_WINDOW_HEIGHT, MAX_WINDOW_DIMENSION)
    ? Math.round(value.height)
    : DEFAULT_WINDOW_HEIGHT;
  const x =
    within(value.x, -MAX_COORDINATE, MAX_COORDINATE) &&
    within(value.y, -MAX_COORDINATE, MAX_COORDINATE)
      ? Math.round(value.x)
      : null;
  const y = x === null ? null : Math.round(value.y as number);
  return {
    x,
    y,
    width,
    height,
    maximized: value.maximized === true,
  };
}

function validRect(rect: WindowFrame | undefined): rect is WindowFrame {
  return (
    rect !== undefined &&
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

function intersectionArea(left: WindowFrame, right: WindowFrame): number {
  const overlapWidth =
    Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x);
  const overlapHeight =
    Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y);
  return overlapWidth > 0 && overlapHeight > 0 ? overlapWidth * overlapHeight : 0;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

function centeredFrame(state: WindowState, work: WindowFrame): WindowFrame {
  const width = Math.min(state.width, Math.floor(work.width));
  const height = Math.min(state.height, Math.floor(work.height));
  return {
    x: Math.round(work.x + (work.width - width) / 2),
    y: Math.round(work.y + (work.height - height) / 2),
    width,
    height,
  };
}

/**
 * Resolve a saved window state against the connected displays. The result is
 * always fully visible: saved bounds on a disconnected monitor move back into
 * the nearest work area, oversized frames shrink to fit, and a missing
 * position centers on the primary display.
 */
export function resolveWindowFrame(
  saved: WindowState,
  displays: readonly WindowDisplay[],
): ResolvedWindowFrame {
  const usable = displays.filter(
    (display) => validRect(display.workArea) && validRect(display.bounds),
  );
  if (usable.length === 0) {
    return {
      frame: {
        x: saved.x ?? 0,
        y: saved.y ?? 0,
        width: saved.width,
        height: saved.height,
      },
      maximized: saved.maximized,
    };
  }

  const primary = usable.find((display) => display.isPrimary) ?? usable[0]!;
  if (saved.x === null || saved.y === null) {
    return { frame: centeredFrame(saved, primary.workArea), maximized: saved.maximized };
  }

  const desired: WindowFrame = {
    x: saved.x,
    y: saved.y,
    width: saved.width,
    height: saved.height,
  };
  let target = primary;
  let bestArea = 0;
  for (const display of usable) {
    const area = intersectionArea(desired, display.workArea);
    if (area > bestArea) {
      target = display;
      bestArea = area;
    }
  }

  const work = target.workArea;
  const width = Math.min(saved.width, Math.floor(work.width));
  const height = Math.min(saved.height, Math.floor(work.height));
  const x = clamp(saved.x, work.x, work.x + work.width - width);
  const y = clamp(saved.y, work.y, work.y + work.height - height);
  return {
    frame: {
      x: Math.round(x),
      y: Math.round(y),
      width,
      height,
    },
    maximized: saved.maximized,
  };
}

/**
 * Keeps the last normal (non-maximized) window bounds while move/resize events
 * stream in. Maximized frames never overwrite the normal bounds used on restore.
 */
export class WindowStateTracker {
  private state: WindowState;

  constructor(initial: WindowState = defaultWindowState()) {
    this.state = sanitizeWindowState(initial);
  }

  snapshot(): WindowState {
    return { ...this.state };
  }

  recordMaximized(maximized: boolean): void {
    this.state = { ...this.state, maximized };
  }

  recordMove(position: { x: number; y: number }, maximized: boolean): void {
    if (maximized) {
      this.recordMaximized(true);
      return;
    }
    if (!within(position.x, -MAX_COORDINATE, MAX_COORDINATE)) return;
    if (!within(position.y, -MAX_COORDINATE, MAX_COORDINATE)) return;
    this.state = {
      ...this.state,
      x: Math.round(position.x),
      y: Math.round(position.y),
      maximized: false,
    };
  }

  recordResize(
    frame: { x?: number; y?: number; width: number; height: number },
    maximized: boolean,
  ): void {
    if (maximized) {
      this.recordMaximized(true);
      return;
    }
    if (!within(frame.width, MIN_WINDOW_WIDTH, MAX_WINDOW_DIMENSION)) return;
    if (!within(frame.height, MIN_WINDOW_HEIGHT, MAX_WINDOW_DIMENSION)) return;
    const hasPosition =
      within(frame.x, -MAX_COORDINATE, MAX_COORDINATE) &&
      within(frame.y, -MAX_COORDINATE, MAX_COORDINATE);
    this.state = {
      ...this.state,
      ...(hasPosition
        ? { x: Math.round(frame.x as number), y: Math.round(frame.y as number) }
        : {}),
      width: Math.round(frame.width),
      height: Math.round(frame.height),
      maximized: false,
    };
  }
}

/** Best-effort atomic JSON persistence for main-window geometry. */
export class WindowStateStore {
  private readonly path: string;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.path = join(dataDir, "window-state.json");
  }

  load(): WindowState {
    try {
      return sanitizeWindowState(JSON.parse(readFileSync(this.path, "utf8")));
    } catch {
      return defaultWindowState();
    }
  }

  save(state: WindowState): WindowState {
    const next = sanitizeWindowState(state);
    writeFileAtomic.sync(this.path, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    return next;
  }
}
