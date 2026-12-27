import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createDefaultUiPreferences,
  DEFAULT_UI_SCALE,
  MAX_MONITOR_LIST_WIDTH,
  MIN_MONITOR_LIST_WIDTH,
  readUiPreferencesInput,
  sanitizeMonitorListWidth,
  sanitizeUiPreferences,
  sanitizeUiScale,
  UI_SCALE_OPTIONS,
} from "@shared/settings/uiPreferences";
import { AppService } from "@/main/app/AppService";
import { PreferencesStore } from "@/main/storage/AppStorage";
import {
  clampMonitorListWidth,
  defaultMonitorListWidth,
  MONITOR_SPLIT_HANDLE_WIDTH,
  MONITOR_SPLIT_KEYBOARD_STEP,
  monitorListWidthFromPointer,
  monitorListWidthPercent,
  monitorSplitBounds,
  resolveMonitorListWidth,
} from "@/renderer/lib/monitor/monitorSplit";
import { makeTempDir, removeDir } from "../support/helpers";

const cleanups: string[] = [];

afterEach(() => {
  while (cleanups.length > 0) removeDir(cleanups.pop()!);
});

function makeService(): { service: AppService; dataDir: string } {
  const root = makeTempDir("workspace");
  cleanups.push(root);
  const dataDir = join(root, "data");
  return {
    dataDir,
    service: new AppService({
      dataDir,
      downloadsDir: join(root, "downloads"),
      emit: () => undefined,
      configWatchIntervalMs: 0,
    }),
  };
}

describe("interface preferences", () => {
  test("defaults to 100% scale and the automatic Monitor split", () => {
    expect(createDefaultUiPreferences()).toEqual({
      scale: DEFAULT_UI_SCALE,
      monitorListWidth: null,
    });
    expect(DEFAULT_UI_SCALE).toBe(1);
    expect(UI_SCALE_OPTIONS).toEqual([0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5]);
  });

  test("sanitizes persisted values field by field", () => {
    expect(sanitizeUiPreferences(null)).toEqual({ scale: 1, monitorListWidth: null });
    expect(sanitizeUiPreferences({ scale: 1.25, monitorListWidth: 512 })).toEqual({
      scale: 1.25,
      monitorListWidth: 512,
    });
    expect(sanitizeUiScale(1.2)).toBe(1.25);
    expect(sanitizeUiScale(0.5)).toBe(0.75);
    expect(sanitizeUiScale(2)).toBe(1.5);
    expect(sanitizeUiScale(Number.NaN)).toBe(1);
    expect(sanitizeMonitorListWidth(50)).toBe(MIN_MONITOR_LIST_WIDTH);
    expect(sanitizeMonitorListWidth(9999)).toBe(MAX_MONITOR_LIST_WIDTH);
    expect(sanitizeMonitorListWidth(456.7)).toBe(457);
    expect(sanitizeMonitorListWidth("wide")).toBeNull();
    expect(sanitizeUiPreferences({ scale: "huge", monitorListWidth: 480 })).toEqual({
      scale: 1,
      monitorListWidth: 480,
    });
  });

  test("strictly validates RPC interface preferences", () => {
    expect(readUiPreferencesInput({ scale: 1.5, monitorListWidth: null })).toEqual({
      ok: true,
      ui: { scale: 1.5, monitorListWidth: null },
    });
    expect(readUiPreferencesInput({ scale: 0.75, monitorListWidth: 720 })).toEqual({
      ok: true,
      ui: { scale: 0.75, monitorListWidth: 720 },
    });
    expect(readUiPreferencesInput(null).ok).toBe(false);
    expect(readUiPreferencesInput({ scale: 1.2, monitorListWidth: null }).ok).toBe(false);
    expect(readUiPreferencesInput({ scale: 1, monitorListWidth: 100 }).ok).toBe(false);
    expect(readUiPreferencesInput({ scale: 1, monitorListWidth: 480.5 }).ok).toBe(false);
    expect(readUiPreferencesInput({ scale: 1 }).ok).toBe(false);
  });

  test("sanitizes hand-edited ui values in preferences.json", () => {
    const root = makeTempDir("ui-prefs");
    cleanups.push(root);
    writeFileSync(
      join(root, "preferences.json"),
      JSON.stringify({
        transferRedirects: "allow",
        chatSigning: "auto",
        ui: { scale: 1.2, monitorListWidth: 9999 },
      }),
      "utf8",
    );
    expect(new PreferencesStore(root).get().ui).toEqual({ scale: 1.25, monitorListWidth: 720 });

    writeFileSync(
      join(root, "preferences.json"),
      JSON.stringify({ ui: { scale: "huge", monitorListWidth: "wide" } }),
      "utf8",
    );
    expect(new PreferencesStore(root).get().ui).toEqual({ scale: 1, monitorListWidth: null });
  });

  test("updates persist through AppService, PreferencesStore, and reload", async () => {
    const { service, dataDir } = makeService();
    expect(service.getBootstrap().preferences.ui).toEqual({ scale: 1, monitorListWidth: null });

    const updated = await service.updatePreferences({
      ...service.getPreferences(),
      ui: { scale: 1.25, monitorListWidth: 512 },
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.data.preferences.ui).toEqual({ scale: 1.25, monitorListWidth: 512 });
    expect(updated.data.logStatus.resolvedDirectory).toContain("logs");

    expect(new PreferencesStore(dataDir).get().ui).toEqual({
      scale: 1.25,
      monitorListWidth: 512,
    });
    const reloaded = new AppService({
      dataDir,
      downloadsDir: join(dataDir, "..", "downloads"),
      emit: () => undefined,
      configWatchIntervalMs: 0,
    });
    expect(reloaded.getPreferences().ui).toEqual({ scale: 1.25, monitorListWidth: 512 });

    const invalidScale = await service.updatePreferences({
      ...service.getPreferences(),
      ui: { scale: 1.2, monitorListWidth: null },
    });
    expect(invalidScale.ok).toBe(false);
    if (!invalidScale.ok) expect(invalidScale.error.code).toBe("invalid_preferences");
    const invalidWidth = await service.updatePreferences({
      ...service.getPreferences(),
      ui: { scale: 1, monitorListWidth: 10_000 },
    });
    expect(invalidWidth.ok).toBe(false);
    expect(service.getPreferences().ui).toEqual({ scale: 1.25, monitorListWidth: 512 });
  });
});

describe("Monitor splitter math", () => {
  test("derives bounds from the container, minimum detail width, and handle", () => {
    expect(monitorSplitBounds(1296)).toEqual({ min: 320, max: 720 });
    expect(monitorSplitBounds(900)).toEqual({
      min: 320,
      max: 900 - MONITOR_SPLIT_HANDLE_WIDTH - 360,
    });
    const tiny = monitorSplitBounds(500);
    expect(tiny.max).toBe(500 - MONITOR_SPLIT_HANDLE_WIDTH - 360);
    expect(tiny.min).toBe(tiny.max);
    expect(monitorSplitBounds(0)).toEqual({ min: 0, max: 0 });
  });

  test("resolves default, persisted, pointer, and clamped widths", () => {
    expect(defaultMonitorListWidth(1296)).toBe(583);
    expect(defaultMonitorListWidth(900)).toBe(405);
    expect(resolveMonitorListWidth(null, 1296)).toBe(583);
    expect(resolveMonitorListWidth(512, 1296)).toBe(512);
    expect(resolveMonitorListWidth(720, 900)).toBe(533);
    expect(resolveMonitorListWidth(100, 1296)).toBe(320);
    expect(clampMonitorListWidth(480, 0)).toBe(320);
    expect(clampMonitorListWidth(Number.NaN, 1296)).toBe(320);
    expect(monitorListWidthFromPointer(583, 100, 1296)).toBe(683);
    expect(monitorListWidthFromPointer(405, 400, 900)).toBe(533);
    expect(MONITOR_SPLIT_KEYBOARD_STEP).toBe(24);
    expect(monitorListWidthPercent(583, 1296)).toBe(45);
    expect(monitorListWidthPercent(583, 0)).toBe(0);
  });
});
