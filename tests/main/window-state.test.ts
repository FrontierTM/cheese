import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  defaultWindowState,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  resolveWindowFrame,
  sanitizeWindowState,
  type WindowDisplay,
  WindowStateStore,
  WindowStateTracker,
} from "@/main/window/windowState";
import { makeTempDir, removeDir } from "../support/helpers";

const cleanups: string[] = [];

afterEach(() => {
  while (cleanups.length > 0) removeDir(cleanups.pop()!);
});

const primary: WindowDisplay = {
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  isPrimary: true,
};

const secondary: WindowDisplay = {
  bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
  workArea: { x: 1920, y: 0, width: 2560, height: 1400 },
};

describe("window state sanitization", () => {
  test("falls back to the default 1320x860 window for malformed state", () => {
    expect(defaultWindowState()).toEqual({
      x: null,
      y: null,
      width: 1320,
      height: 860,
      maximized: false,
    });
    expect(sanitizeWindowState(null)).toEqual(defaultWindowState());
    expect(sanitizeWindowState({ width: 10, height: -5, x: 100, y: 100 })).toEqual({
      x: 100,
      y: 100,
      width: DEFAULT_WINDOW_WIDTH,
      height: DEFAULT_WINDOW_HEIGHT,
      maximized: false,
    });
    expect(
      sanitizeWindowState({
        width: DEFAULT_WINDOW_WIDTH,
        height: DEFAULT_WINDOW_HEIGHT,
        x: 10,
        y: "bad",
      }),
    ).toEqual(defaultWindowState());
  });

  test("rounds valid bounds and rejects incomplete positions", () => {
    expect(
      sanitizeWindowState({ x: 120.4, y: 80.6, width: 1000.4, height: 700.6, maximized: true }),
    ).toEqual({ x: 120, y: 81, width: 1000, height: 701, maximized: true });
    expect(sanitizeWindowState({ x: Number.NaN, y: 20, width: 1000, height: 700 })).toEqual({
      x: null,
      y: null,
      width: 1000,
      height: 700,
      maximized: false,
    });
    expect(sanitizeWindowState({ x: 99_999_999, y: 0, width: 1000, height: 700 }).x).toBeNull();
    expect(sanitizeWindowState({ x: 0, y: 0, width: 999_999, height: 999_999 })).toEqual({
      x: 0,
      y: 0,
      width: DEFAULT_WINDOW_WIDTH,
      height: DEFAULT_WINDOW_HEIGHT,
      maximized: false,
    });
  });
});

describe("window state restore", () => {
  test("centers the default window on the primary work area", () => {
    const resolved = resolveWindowFrame(defaultWindowState(), [primary]);
    expect(resolved).toEqual({
      frame: { x: 300, y: 90, width: 1320, height: 860 },
      maximized: false,
    });
  });

  test("shrinks oversized windows to fit the target work area", () => {
    const resolved = resolveWindowFrame(
      { x: 50, y: 50, width: 3000, height: 2000, maximized: false },
      [primary],
    );
    expect(resolved.frame).toEqual({ x: 0, y: 0, width: 1920, height: 1040 });
  });

  test("keeps saved bounds on the secondary monitor", () => {
    const resolved = resolveWindowFrame(
      { x: 2100, y: 100, width: 1100, height: 760, maximized: false },
      [primary, secondary],
    );
    expect(resolved.frame).toEqual({ x: 2100, y: 100, width: 1100, height: 760 });
  });

  test("pulls off-screen saved windows fully back into a visible work area", () => {
    const right = resolveWindowFrame(
      { x: 5000, y: 100, width: 1100, height: 760, maximized: false },
      [primary, secondary],
    );
    expect(right.frame).toEqual({ x: 820, y: 100, width: 1100, height: 760 });

    const negative = resolveWindowFrame(
      { x: -500, y: -400, width: 1100, height: 760, maximized: false },
      [primary],
    );
    expect(negative.frame).toEqual({ x: 0, y: 0, width: 1100, height: 760 });
  });

  test("clamps against work-area offsets and preserves maximized", () => {
    const display: WindowDisplay = {
      bounds: { x: 0, y: 0, width: 1440, height: 900 },
      workArea: { x: 0, y: 40, width: 1440, height: 800 },
      isPrimary: true,
    };
    const resolved = resolveWindowFrame(
      { x: 1000, y: 700, width: 900, height: 700, maximized: true },
      [display],
    );
    expect(resolved).toEqual({
      frame: { x: 540, y: 140, width: 900, height: 700 },
      maximized: true,
    });
  });

  test("falls back to the raw frame when display discovery is unavailable", () => {
    expect(
      resolveWindowFrame({ x: 10, y: 20, width: 1000, height: 700, maximized: true }, []),
    ).toEqual({
      frame: { x: 10, y: 20, width: 1000, height: 700 },
      maximized: true,
    });
  });
});

describe("window state tracking and persistence", () => {
  test("maximized frames never overwrite the last normal bounds", () => {
    const tracker = new WindowStateTracker({
      x: 100,
      y: 120,
      width: 1200,
      height: 800,
      maximized: false,
    });
    tracker.recordResize({ x: 0, y: 0, width: 1920, height: 1040 }, true);
    tracker.recordMove({ x: 0, y: 0 }, true);
    expect(tracker.snapshot()).toEqual({
      x: 100,
      y: 120,
      width: 1200,
      height: 800,
      maximized: true,
    });

    tracker.recordMaximized(false);
    tracker.recordMove({ x: 140, y: 160 }, false);
    tracker.recordResize({ x: 140, y: 160, width: 980, height: 720 }, false);
    expect(tracker.snapshot()).toEqual({
      x: 140,
      y: 160,
      width: 980,
      height: 720,
      maximized: false,
    });

    tracker.recordResize({ width: MIN_WINDOW_WIDTH - 1, height: MIN_WINDOW_HEIGHT }, false);
    expect(tracker.snapshot().width).toBe(980);
  });

  test("round-trips through window-state.json and survives corruption", () => {
    const root = makeTempDir("window-state");
    cleanups.push(root);
    const store = new WindowStateStore(root);
    expect(store.load()).toEqual(defaultWindowState());

    const saved = store.save({
      x: 220,
      y: 140,
      width: 1180,
      height: 820,
      maximized: false,
    });
    expect(saved).toEqual({ x: 220, y: 140, width: 1180, height: 820, maximized: false });
    expect(existsSync(join(root, "window-state.json"))).toBe(true);
    expect(JSON.parse(readFileSync(join(root, "window-state.json"), "utf8"))).toEqual(saved);
    expect(store.load()).toEqual(saved);
    expect(new WindowStateStore(root).load()).toEqual(saved);

    writeFileSync(join(root, "window-state.json"), "{not json", "utf8");
    expect(store.load()).toEqual(defaultWindowState());
  });
});
