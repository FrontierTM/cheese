import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  createIdleLiveViewStatus,
  DEFAULT_LIVE_VIEW_SETTINGS,
  readLiveViewSettingsInput,
  sanitizeLiveViewSettings,
} from "@shared/live/liveView";
import { AppService } from "@/main/app/AppService";
import { LiveViewStore } from "@/main/live/LiveViewStore";
import { createFakeMineflayerBot } from "../support/botFixtures";
import { makeTempDir, removeDir } from "../support/helpers";

describe("live view", () => {
  test("validates and sanitizes live-view settings", () => {
    expect(sanitizeLiveViewSettings(null)).toEqual(DEFAULT_LIVE_VIEW_SETTINGS);
    expect(sanitizeLiveViewSettings({ fps: 12, extra: "ignored" })).toEqual({
      ...DEFAULT_LIVE_VIEW_SETTINGS,
      fps: 12,
    });
    expect(
      sanitizeLiveViewSettings({
        fps: 999,
        width: 10,
        height: 9999,
        viewDistance: 50,
        fov: 5,
        quality: 300,
        includeHud: "no",
        showTabList: true,
        showDebug: 1,
        nametags: "bogus",
      }),
    ).toEqual({
      ...DEFAULT_LIVE_VIEW_SETTINGS,
      fps: 30,
      width: 160,
      height: 720,
      viewDistance: 8,
      fov: 30,
      quality: 100,
      includeHud: DEFAULT_LIVE_VIEW_SETTINGS.includeHud,
      showTabList: true,
      showDebug: DEFAULT_LIVE_VIEW_SETTINGS.showDebug,
      nametags: "vanilla",
    });

    const valid = readLiveViewSettingsInput({
      ...DEFAULT_LIVE_VIEW_SETTINGS,
      fps: 12,
      width: 480,
      height: 270,
      nametags: "all",
    });
    expect(valid).toEqual({
      ok: true,
      settings: {
        ...DEFAULT_LIVE_VIEW_SETTINGS,
        fps: 12,
        width: 480,
        height: 270,
        nametags: "all",
      },
    });

    for (const [patch, fragment] of [
      [{ fps: 0 }, "FPS"],
      [{ fps: 1.5 }, "FPS"],
      [{ width: 100 }, "frame size"],
      [{ height: 2000 }, "frame size"],
      [{ viewDistance: 9 }, "view distance"],
      [{ fov: 120 }, "field of view"],
      [{ quality: 20 }, "JPEG quality"],
      [{ includeHud: "yes" }, "toggles"],
      [{ nametags: "everyone" }, "nametags"],
    ] as const) {
      const result = readLiveViewSettingsInput({
        ...DEFAULT_LIVE_VIEW_SETTINGS,
        ...patch,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toContain(fragment);
    }
    expect(readLiveViewSettingsInput("nope").ok).toBe(false);
  });

  test("renders live frames for an active bot without recording bot activity", async () => {
    const root = makeTempDir("live-view");
    const service = new AppService({
      dataDir: join(root, "data"),
      downloadsDir: join(root, "downloads"),
      emit: () => undefined,
      configWatchIntervalMs: 0,
      botFactory: () => {
        const fixture = createFakeMineflayerBot();
        setTimeout(() => {
          fixture.bot.emit("login");
          fixture.bot.emit("spawn");
        }, 10);
        return fixture.bot;
      },
    });
    try {
      const idleStatus = createIdleLiveViewStatus();
      expect(service.getLiveViewState()).toEqual({
        settings: DEFAULT_LIVE_VIEW_SETTINGS,
        status: idleStatus,
      });
      expect(await service.renderLiveFrame()).toEqual({ status: "unavailable", live: idleStatus });

      await service
        .getBotService()
        .launchBot(
          { host: "127.0.0.1", port: 25565, username: "ProbeBot", version: "1.21.4" },
          { waitForSpawn: true, spawnTimeoutMs: 5000 },
        );
      expect(service.getLiveViewState().status).toMatchObject({
        source: "bot",
        state: "ready",
        username: "ProbeBot",
        version: "1.21.4",
        message: null,
      });

      const savedSettings = {
        ...DEFAULT_LIVE_VIEW_SETTINGS,
        fps: 12,
        width: 320,
        height: 180,
        viewDistance: 2,
        fov: 90,
        quality: 70,
        includeHud: false,
        showTabList: true,
        showDebug: true,
        nametags: "all" as const,
      };
      expect(service.updateLiveViewSettings(savedSettings)).toEqual({
        ok: true,
        data: { settings: savedSettings },
      });
      expect(new LiveViewStore(join(root, "data")).get()).toEqual(savedSettings);

      const activityBefore = service.getBotsSnapshot().recentActivity.length;
      const rendered = await service.renderLiveFrame();
      expect(rendered.status).toBe("frame");
      if (rendered.status !== "frame") throw new Error("expected a rendered frame");
      expect(rendered.live).toMatchObject({
        source: "bot",
        state: "ready",
        username: "ProbeBot",
      });
      expect(rendered.frame.mimeType).toBe("image/jpeg");
      expect(rendered.frame.meta).toMatchObject({
        source: "bot",
        username: "ProbeBot",
        width: 320,
        height: 180,
      });
      expect(rendered.frame.meta.renderMs).toBeGreaterThanOrEqual(0);
      const imageBytes = Buffer.from(rendered.frame.imageBase64, "base64");
      expect(imageBytes.subarray(0, 3).toString("hex")).toBe("ffd8ff");
      expect(rendered.frame.meta.bytes).toBe(imageBytes.length);

      const activityAfter = service.getBotsSnapshot().recentActivity;
      expect(activityAfter.length).toBe(activityBefore);
      expect(activityAfter.some((entry) => entry.kind === "render")).toBe(false);

      const invalid = service.updateLiveViewSettings({ ...savedSettings, fps: 0 });
      expect(invalid.ok).toBe(false);
      if (!invalid.ok) expect(invalid.error.code).toBe("invalid_live_view_settings");
      expect(service.getLiveViewState().settings.fps).toBe(12);

      // Concurrent frame requests share the same in-flight render.
      const [first, second] = await Promise.all([
        service.renderLiveFrame(),
        service.renderLiveFrame(),
      ]);
      expect(first).toBe(second);
      expect(first.status).toBe("frame");

      // Re-enabled HUD/debug overlays still render a frame.
      expect(
        service.updateLiveViewSettings({
          ...savedSettings,
          includeHud: true,
          width: 480,
          height: 270,
        }).ok,
      ).toBe(true);
      const withHud = await service.renderLiveFrame();
      expect(withHud.status).toBe("frame");
      if (withHud.status === "frame") {
        expect(withHud.frame.meta).toMatchObject({ width: 480, height: 270 });
        const hudBytes = Buffer.from(withHud.frame.imageBase64, "base64");
        expect(hudBytes.subarray(0, 3).toString("hex")).toBe("ffd8ff");
        expect(hudBytes.length).toBeGreaterThan(0);
      }

      service.getBotService().disconnectBot();
      expect(service.getLiveViewState().status.state).toBe("idle");
      expect((await service.renderLiveFrame()).status).toBe("unavailable");
    } finally {
      await service.dispose();
      removeDir(root);
    }
  }, 30_000);
});
