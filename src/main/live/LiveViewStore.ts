import { mkdirSync } from "node:fs";
import {
  DEFAULT_LIVE_VIEW_SETTINGS,
  type LiveViewSettings,
  sanitizeLiveViewSettings,
} from "@shared/live/liveView";
import Conf from "conf";

/** Live-view settings stored in `live-view.json`. */
export class LiveViewStore {
  private readonly conf: Conf<{ settings: LiveViewSettings }>;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.conf = new Conf<{ settings: LiveViewSettings }>({
      cwd: dataDir,
      configName: "live-view",
      defaults: { settings: { ...DEFAULT_LIVE_VIEW_SETTINGS } },
    });
  }

  get(): LiveViewSettings {
    try {
      return sanitizeLiveViewSettings(this.conf.get("settings"));
    } catch {
      return { ...DEFAULT_LIVE_VIEW_SETTINGS };
    }
  }

  save(settings: LiveViewSettings): LiveViewSettings {
    const sanitized = sanitizeLiveViewSettings(settings);
    this.conf.set("settings", sanitized);
    return sanitized;
  }
}
