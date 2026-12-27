import type { MicrosoftDeviceCode, MicrosoftProfileSummary } from "@shared/contracts/models";
import { useCallback, useEffect, useRef, useState } from "react";
import { useInterval, useIsMounted } from "usehooks-ts";
import { action } from "@/renderer/lib/platform/rpc";
import { useAppStore } from "@/renderer/store/appStore";

export type MicrosoftFlowPhase = "idle" | "starting" | "waiting" | "success" | "saving" | "error";

export interface MicrosoftFlowError {
  code: string;
  message: string;
}

export interface MicrosoftAuthFlow {
  phase: MicrosoftFlowPhase;
  deviceCode: MicrosoftDeviceCode | null;
  profile: MicrosoftProfileSummary | null;
  errorMessage: string | null;
  saveError: MicrosoftFlowError | null;
  /** Timestamp (ms) when the device code was received. */
  startedAt: number | null;
  /** Ticking clock (ms) refreshed every second while waiting. */
  now: number;
  start: () => void;
  retry: () => void;
  save: () => void;
  cancel: () => void;
}

const CANCEL_TIMEOUT_MS = 10_000;

export function useMicrosoftAuthFlow(onSaved: () => void): MicrosoftAuthFlow {
  const authEvent = useAppStore((state) => state.microsoftAuthEvent);
  const applyAccountAdded = useAppStore((state) => state.applyAccountAdded);
  const pushToast = useAppStore((state) => state.pushToast);

  const [phase, setPhase] = useState<MicrosoftFlowPhase>("idle");
  const [deviceCode, setDeviceCode] = useState<MicrosoftDeviceCode | null>(null);
  const [profile, setProfile] = useState<MicrosoftProfileSummary | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<MicrosoftFlowError | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState<number>(() => Date.now());

  const flowIdRef = useRef<string | null>(null);
  /** True once the flow succeeded, was cancelled, or was saved. */
  const settledRef = useRef(false);
  const savingRef = useRef(false);
  const isMounted = useIsMounted();
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  // Best-effort cancel when the dialog disappears with an unresolved flow.
  useEffect(() => {
    return () => {
      const flowId = flowIdRef.current;
      if (flowId && !settledRef.current && !savingRef.current) {
        flowIdRef.current = null;
        settledRef.current = true;
        void action("microsoftAuthCancel", { flowId }, { timeoutMs: CANCEL_TIMEOUT_MS });
      }
    };
  }, []);

  // Expiry countdown tick while a device code is displayed.
  useInterval(() => setNow(Date.now()), phase === "waiting" ? 1000 : null);

  const cancel = useCallback(() => {
    if (savingRef.current) return;
    const flowId = flowIdRef.current;
    const unresolved = Boolean(flowId) && !settledRef.current;
    flowIdRef.current = null;
    settledRef.current = true;
    if (flowId && unresolved) {
      void action("microsoftAuthCancel", { flowId }, { timeoutMs: CANCEL_TIMEOUT_MS });
    }
    setPhase("idle");
    setDeviceCode(null);
    setProfile(null);
    setErrorMessage(null);
    setSaveError(null);
    setStartedAt(null);
  }, []);

  const start = useCallback(async () => {
    // Retrying a failed flow: cancel the previous flow first.
    const staleFlowId = flowIdRef.current;
    if (staleFlowId && !settledRef.current) {
      flowIdRef.current = null;
      void action("microsoftAuthCancel", { flowId: staleFlowId }, { timeoutMs: CANCEL_TIMEOUT_MS });
    }

    settledRef.current = false;
    setPhase("starting");
    setDeviceCode(null);
    setProfile(null);
    setErrorMessage(null);
    setSaveError(null);

    const result = await action("microsoftAuthStart", {}, { timeoutMs: 45_000 });

    if (!isMounted()) {
      if (result.ok) {
        void action(
          "microsoftAuthCancel",
          { flowId: result.data.flowId },
          { timeoutMs: CANCEL_TIMEOUT_MS },
        );
      }
      return;
    }

    if (!result.ok) {
      settledRef.current = true;
      setPhase("error");
      setErrorMessage(result.error.message);
      return;
    }

    if (settledRef.current) {
      // The user cancelled while the code was still being requested.
      void action(
        "microsoftAuthCancel",
        { flowId: result.data.flowId },
        { timeoutMs: CANCEL_TIMEOUT_MS },
      );
      return;
    }

    flowIdRef.current = result.data.flowId;
    const receivedAt = Date.now();
    setDeviceCode(result.data);
    setStartedAt(receivedAt);
    setNow(receivedAt);
    setPhase("waiting");
  }, [isMounted]);

  // React to microsoftAuthUpdated messages for the active flow.
  useEffect(() => {
    if (!authEvent || phase !== "waiting") return;
    const activeFlowId = flowIdRef.current;
    const payload = authEvent.payload;
    if (!activeFlowId || payload.flowId !== activeFlowId) return;

    if (payload.state === "success") {
      settledRef.current = true;
      setProfile(payload.profile);
      setSaveError(null);
      setPhase("success");
    } else {
      setErrorMessage(payload.error.message);
      setPhase("error");
    }
  }, [authEvent, phase]);

  const save = useCallback(async () => {
    const flowId = flowIdRef.current;
    if (!flowId || phase !== "success" || savingRef.current) return;

    savingRef.current = true;
    setPhase("saving");
    setSaveError(null);

    const result = await action("microsoftAuthSave", { flowId }, { timeoutMs: 60_000 });
    savingRef.current = false;

    if (!isMounted()) {
      if (result.ok) {
        applyAccountAdded(result.data.account, result.data.settings);
      }
      return;
    }

    if (!result.ok) {
      setPhase("success");
      setSaveError({ code: result.error.code, message: result.error.message });
      return;
    }

    flowIdRef.current = null;
    settledRef.current = true;
    applyAccountAdded(result.data.account, result.data.settings);
    pushToast({
      kind: "success",
      title: "Microsoft account added",
      description: `Microsoft account (${result.data.account.username})`,
    });
    onSavedRef.current();
  }, [applyAccountAdded, isMounted, phase, pushToast]);

  return {
    phase,
    deviceCode,
    profile,
    errorMessage,
    saveError,
    startedAt,
    now,
    start: () => void start(),
    retry: () => void start(),
    save: () => void save(),
    cancel,
  };
}
