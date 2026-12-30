import {
  createIdleLiveViewStatus,
  type LiveViewFrameMeta,
  type LiveViewSettings,
  type LiveViewStatus,
} from "@shared/live/liveView";
import { useEffect, useRef, useState } from "react";
import { errorMessage } from "@/renderer/lib/platform/errors";
import { liveRequest } from "@/renderer/lib/platform/liveRpc";

export interface LiveViewStreamStats {
  actualFps: number;
  renderMs: number;
}

export interface LiveViewStream {
  status: LiveViewStatus;
  frameSrc: string | null;
  meta: LiveViewFrameMeta | null;
  stats: LiveViewStreamStats;
  streamError: string | null;
}

const IDLE_POLL_MS = 400;
const FPS_SMOOTHING = 0.25;
const EMPTY_STATS: LiveViewStreamStats = { actualFps: 0, renderMs: 0 };

/** setTimeout that resolves immediately when the aborted stream shuts down. */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    let timer = 0;
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Requests frames from the main process one at a time: the next frame is only
 * asked for after the previous one arrives, so slow renders lower the actual
 * FPS instead of building a queue. Idle/connecting states poll gently so the
 * stream starts on its own as soon as a session becomes ready.
 */
export function useLiveViewStream(settings: LiveViewSettings, paused: boolean): LiveViewStream {
  const [status, setStatus] = useState<LiveViewStatus>(createIdleLiveViewStatus);
  const [frameSrc, setFrameSrc] = useState<string | null>(null);
  const [meta, setMeta] = useState<LiveViewFrameMeta | null>(null);
  const [stats, setStats] = useState<LiveViewStreamStats>(EMPTY_STATS);
  const [streamError, setStreamError] = useState<string | null>(null);

  const fpsRef = useRef(settings.fps);
  const pausedRef = useRef(paused);
  useEffect(() => {
    fpsRef.current = settings.fps;
  }, [settings.fps]);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let lastFrameAt: number | null = null;
    let smoothedFps = 0;

    const clearFrame = (error: string | null) => {
      lastFrameAt = null;
      smoothedFps = 0;
      setFrameSrc(null);
      setMeta(null);
      setStats(EMPTY_STATS);
      setStreamError(error);
    };

    const refreshPausedStatus = async () => {
      try {
        const state = await liveRequest("getLiveViewState", {});
        if (!signal.aborted) setStatus(state.status);
      } catch {
        // Keep the frozen frame visible; resuming surfaces transport errors.
      }
    };

    const run = async () => {
      while (!signal.aborted) {
        if (pausedRef.current) {
          lastFrameAt = null;
          await refreshPausedStatus();
          await wait(IDLE_POLL_MS, signal);
          continue;
        }

        const startedAt = performance.now();
        let receivedFrame = false;
        try {
          const response = await liveRequest("renderLiveFrame", {});
          if (signal.aborted) break;
          setStatus(response.live);
          if (response.status === "frame") {
            receivedFrame = true;
            setStreamError(null);
            setFrameSrc(`data:${response.frame.mimeType};base64,${response.frame.imageBase64}`);
            setMeta(response.frame.meta);
            const now = performance.now();
            if (lastFrameAt !== null) {
              const instantFps = 1000 / Math.max(1, now - lastFrameAt);
              smoothedFps =
                smoothedFps === 0
                  ? instantFps
                  : smoothedFps + FPS_SMOOTHING * (instantFps - smoothedFps);
            }
            lastFrameAt = now;
            setStats({ actualFps: smoothedFps, renderMs: response.frame.meta.renderMs });
          } else {
            clearFrame(response.status === "error" ? response.message : null);
          }
        } catch (error) {
          if (signal.aborted) break;
          clearFrame(errorMessage(error));
        }

        const sleepMs = receivedFrame
          ? Math.max(0, 1000 / Math.max(1, fpsRef.current) - (performance.now() - startedAt))
          : IDLE_POLL_MS;
        await wait(sleepMs, signal);
      }
    };

    void run();
    return () => controller.abort();
  }, []);

  return { status, frameSrc, meta, stats, streamError };
}
