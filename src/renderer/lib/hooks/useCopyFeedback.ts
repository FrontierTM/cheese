import { useCallback, useRef, useState } from "react";
import { useIsMounted, useUnmount } from "usehooks-ts";
import { copyToClipboard } from "@/renderer/lib/platform/clipboard";

export type CopyFeedbackState = "idle" | "copied" | "failed";

/**
 * Copy text through the app clipboard bridge and expose a temporary
 * copied/failed state that resets after `resetMs`.
 */
export function useCopyFeedback(resetMs = 2000) {
  const [copyState, setCopyState] = useState<CopyFeedbackState>("idle");
  const timerRef = useRef<number | null>(null);
  const isMounted = useIsMounted();

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useUnmount(clearTimer);

  const reset = useCallback(() => {
    clearTimer();
    setCopyState("idle");
  }, [clearTimer]);

  const copy = useCallback(
    async (text: string): Promise<boolean> => {
      const ok = await copyToClipboard(text);
      if (!isMounted()) return ok;
      setCopyState(ok ? "copied" : "failed");
      clearTimer();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setCopyState("idle");
      }, resetMs);
      return ok;
    },
    [clearTimer, isMounted, resetMs],
  );

  return { copyState, copy, reset };
}
