import type { ActionResult } from "@shared/contracts/models";
import {
  type LiveViewFrame,
  type LiveViewRenderResponse,
  type LiveViewSettings,
  type LiveViewState,
  readLiveViewSettingsInput,
} from "@shared/live/liveView";
import { fail, ok } from "@/main/actionResult";
import type { ActiveSessionService } from "@/main/bots/ActiveSessionService";
import type { LiveFrameInput, ScreenshotResult } from "@/main/bots/types";
import { LiveViewStore } from "./LiveViewStore";

export interface LiveViewServiceOptions {
  dataDir: string;
  sessions: ActiveSessionService;
}

function frameInputFromSettings(settings: LiveViewSettings): LiveFrameInput {
  return {
    width: settings.width,
    height: settings.height,
    viewDistance: settings.viewDistance,
    fov: settings.fov,
    quality: settings.quality,
    includeHud: settings.includeHud,
    hud: {
      showDebug: settings.showDebug,
      showTabList: settings.showTabList,
    },
    nametags: settings.nametags,
  };
}

function toLiveViewFrame(shot: ScreenshotResult, renderMs: number): LiveViewFrame {
  return {
    imageBase64: shot.image.toString("base64"),
    mimeType: "image/jpeg",
    meta: {
      source: shot.source,
      username: shot.username,
      capturedAt: shot.capturedAt,
      width: shot.width,
      height: shot.height,
      bytes: shot.bytes,
      renderMs,
      position: shot.position,
      yawDegrees: shot.rotation.yawDegrees,
      pitchDegrees: shot.rotation.pitchDegrees,
      warnings: shot.warnings,
    },
  };
}

/**
 * Backs the separate live view window: persists its stream settings and turns
 * the active bot or proxied session into JPEG frames on demand. Concurrent
 * frame requests share one in-flight render so a slow frame cannot build a
 * backlog.
 */
export class LiveViewService {
  private readonly store: LiveViewStore;
  private settings: LiveViewSettings;
  private inflight: Promise<LiveViewRenderResponse> | null = null;

  constructor(private readonly options: LiveViewServiceOptions) {
    this.store = new LiveViewStore(options.dataDir);
    this.settings = this.store.get();
  }

  getState(): LiveViewState {
    return {
      settings: this.getSettings(),
      status: this.options.sessions.getLiveViewStatus(),
    };
  }

  getSettings(): LiveViewSettings {
    return { ...this.settings };
  }

  updateSettings(input: unknown): ActionResult<{ settings: LiveViewSettings }> {
    const parsed = readLiveViewSettingsInput(input);
    if (!parsed.ok) {
      return fail("invalid_live_view_settings", "Check the live view settings", parsed.message);
    }
    try {
      this.settings = this.store.save(parsed.settings);
    } catch (error) {
      return fail(
        "live_view_save_failed",
        "Could not save live view settings",
        "Cheese could not write the live view settings to app data.",
        "Check that the app data folder is writable, then try again.",
        error instanceof Error ? error.message : String(error),
      );
    }
    return ok({ settings: this.getSettings() });
  }

  renderFrame(): Promise<LiveViewRenderResponse> {
    if (this.inflight) return this.inflight;
    const settings = this.getSettings();
    const render = this.renderFrameWith(settings).finally(() => {
      if (this.inflight === render) this.inflight = null;
    });
    this.inflight = render;
    return render;
  }

  dispose(): void {
    this.inflight = null;
  }

  private async renderFrameWith(settings: LiveViewSettings): Promise<LiveViewRenderResponse> {
    const startedAt = performance.now();
    const outcome = await this.options.sessions.renderLiveFrame(frameInputFromSettings(settings));
    const renderMs = Math.round((performance.now() - startedAt) * 10) / 10;
    if (outcome.status === "frame") {
      return {
        status: "frame",
        live: outcome.live,
        frame: toLiveViewFrame(outcome.frame, renderMs),
      };
    }
    if (outcome.status === "error") {
      return { status: "error", live: outcome.live, message: outcome.message };
    }
    return { status: "unavailable", live: outcome.live };
  }
}
