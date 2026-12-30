import {
  DEFAULT_LIVE_VIEW_SETTINGS,
  type LiveViewSettings,
  sanitizeLiveViewSettings,
} from "@shared/live/liveView";
import { useCallback, useEffect, useRef, useState } from "react";
import { useDebounceCallback, useIsMounted } from "usehooks-ts";
import { errorMessage } from "@/renderer/lib/platform/errors";
import { liveRequest } from "@/renderer/lib/platform/liveRpc";

const SAVE_DEBOUNCE_MS = 150;

export interface LiveViewSettingsController {
  /** Null until the persisted settings arrive from the main process. */
  settings: LiveViewSettings | null;
  loadError: string | null;
  saveError: string | null;
  updateSettings: (patch: Partial<LiveViewSettings>) => void;
  resetSettings: () => void;
}

/**
 * Loads live-view settings from main and persists edits with a short trailing
 * debounce. Out-of-order save responses are ignored so the newest error wins.
 */
export function useLiveViewSettings(): LiveViewSettingsController {
  const [settings, setSettings] = useState<LiveViewSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const settingsRef = useRef<LiveViewSettings | null>(null);
  const saveSequenceRef = useRef(0);
  const isMounted = useIsMounted();

  useEffect(() => {
    void (async () => {
      try {
        const state = await liveRequest("getLiveViewState", {});
        if (!isMounted()) return;
        const loaded = sanitizeLiveViewSettings(state.settings);
        settingsRef.current = loaded;
        setSettings(loaded);
      } catch (error) {
        if (isMounted()) setLoadError(errorMessage(error));
      }
    })();
  }, [isMounted]);

  const persistSettings = useDebounceCallback(async (next: LiveViewSettings) => {
    const sequence = ++saveSequenceRef.current;
    try {
      const result = await liveRequest("updateLiveViewSettings", { settings: next });
      if (!isMounted() || sequence !== saveSequenceRef.current) return;
      setSaveError(result.ok ? null : result.error.message);
    } catch (error) {
      if (!isMounted() || sequence !== saveSequenceRef.current) return;
      setSaveError(errorMessage(error));
    }
  }, SAVE_DEBOUNCE_MS);

  const updateSettings = useCallback(
    (patch: Partial<LiveViewSettings>) => {
      const current = settingsRef.current;
      if (!current) return;
      const next = sanitizeLiveViewSettings({ ...current, ...patch });
      settingsRef.current = next;
      setSettings(next);
      setSaveError(null);
      // Invalidate any in-flight save response as soon as the draft changes.
      saveSequenceRef.current += 1;
      persistSettings(next);
    },
    [persistSettings],
  );

  const resetSettings = useCallback(() => {
    updateSettings({ ...DEFAULT_LIVE_VIEW_SETTINGS });
  }, [updateSettings]);

  return { settings, loadError, saveError, updateSettings, resetSettings };
}
