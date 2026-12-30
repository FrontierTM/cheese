import type { InterceptPausedPacket } from "@shared/intercept";
import { useEffect, useMemo, useState } from "react";
import { interceptJsonError } from "@/renderer/lib/intercept/interceptUi";
import { useAppStore } from "@/renderer/store/appStore";

export type InterceptAction = "resume" | "drop";

/**
 * Owns the paused-packet detail fetch, JSON draft validation, and Resume/Drop
 * mutation state for Monitor's intercept detail panel.
 */
export function useInterceptPacketEditor(selectedInterceptId: string | null, paused: boolean) {
  const loadInterceptedPacket = useAppStore((state) => state.loadInterceptedPacket);
  const forwardInterceptPacket = useAppStore((state) => state.forwardInterceptPacket);
  const dropInterceptPacket = useAppStore((state) => state.dropInterceptPacket);
  const pushToast = useAppStore((state) => state.pushToast);

  const [detail, setDetail] = useState<InterceptPausedPacket | null>(null);
  const [jsonDraft, setJsonDraft] = useState("");
  const [unsafe, setUnsafe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<InterceptAction | null>(null);

  // Load editable JSON only for the paused head; queued rows are read-only.
  useEffect(() => {
    let cancelled = false;
    setActionError(null);
    setUnsafe(false);
    if (!selectedInterceptId || !paused) {
      setDetail(null);
      setJsonDraft("");
      setLoading(false);
      setLoadError(null);
      return;
    }

    setLoading(true);
    setDetail(null);
    setJsonDraft("");
    setLoadError(null);
    void loadInterceptedPacket(selectedInterceptId).then((result) => {
      if (cancelled) return;
      setLoading(false);
      if (!result.ok) {
        setLoadError(result.error.message);
        return;
      }
      setDetail(result.data.packet);
      setJsonDraft(result.data.packet.json);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedInterceptId, paused, loadInterceptedPacket]);

  const jsonError = useMemo(
    () => (detail && jsonDraft !== detail.json ? interceptJsonError(jsonDraft) : null),
    [detail, jsonDraft],
  );
  const edited = detail !== null && jsonDraft !== detail.json;
  const resumeDisabled =
    !paused || !detail || busy !== null || Boolean(jsonError) || loading || Boolean(loadError);

  const changeJsonDraft = (value: string) => {
    setJsonDraft(value);
    if (actionError) setActionError(null);
  };

  const resume = async () => {
    if (!selectedInterceptId || !detail || resumeDisabled) return;
    setBusy("resume");
    setActionError(null);
    const result = await forwardInterceptPacket(
      selectedInterceptId,
      jsonDraft === detail.json ? null : jsonDraft,
      unsafe,
    );
    setBusy(null);
    if (!result.ok) {
      setActionError(result.error.message);
      pushToast({ kind: "error", title: result.error.title, description: result.error.message });
    }
  };

  const drop = async () => {
    if (!selectedInterceptId || !paused || busy !== null) return;
    setBusy("drop");
    setActionError(null);
    const result = await dropInterceptPacket(selectedInterceptId);
    setBusy(null);
    if (!result.ok) {
      setActionError(result.error.message);
      pushToast({ kind: "error", title: result.error.title, description: result.error.message });
    }
  };

  return {
    detail,
    jsonDraft,
    changeJsonDraft,
    unsafe,
    setUnsafe,
    loading,
    loadError,
    actionError,
    busy,
    edited,
    jsonError,
    resumeDisabled,
    resume,
    drop,
  };
}
