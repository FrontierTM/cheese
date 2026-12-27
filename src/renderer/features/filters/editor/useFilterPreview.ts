import type { PacketSearchResult, PacketSummary } from "@shared/contracts/models";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { action } from "@/renderer/lib/platform/rpc";
import { useAppStore } from "@/renderer/store/appStore";

const PREVIEW_DEBOUNCE_MS = 250;

export type FilterPreviewState =
  | { status: "idle" }
  | { status: "searching"; query: string }
  | { status: "ready"; query: string; matches: PacketSearchResult[] }
  | { status: "error"; query: string; message: string };

export interface FilterPreviewSummary {
  matched: number;
  contentHits: number;
  samples: PacketSummary[];
}

export interface FilterPreviewInput {
  /** Trimmed, valid query to preview; empty when the editor is closed or invalid. */
  previewQuery: string;
  captureGeneration: number;
  /** Changes when a draft is reopened, forcing the preview to re-run. */
  editorSession: number;
  packets: readonly PacketSummary[];
}

/** Debounced, stale-safe live preview of how many captured packets match a filter query. */
export function useFilterPreview({
  previewQuery,
  captureGeneration,
  editorSession,
  packets,
}: FilterPreviewInput) {
  const [preview, setPreview] = useState<FilterPreviewState>({ status: "idle" });
  const sequenceRef = useRef(0);
  const signatureRef = useRef("");

  const packetById = useMemo(
    () => new Map(packets.map((packet) => [packet.id, packet])),
    [packets],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: editorSession re-runs the preview when a draft is reopened with the same query
  useEffect(() => {
    sequenceRef.current += 1;
    const sequence = sequenceRef.current;
    signatureRef.current = "";
    if (!previewQuery) {
      setPreview((prev) => (prev.status === "idle" ? prev : { status: "idle" }));
      return;
    }
    const generation = captureGeneration;
    setPreview({ status: "searching", query: previewQuery });
    let inFlight = false;
    const refresh = () => {
      if (inFlight) return;
      const state = useAppStore.getState();
      if (state.captureGeneration !== generation || state.packets.length === 0) return;
      const newest = state.packets[0];
      const signature = `${state.captureGeneration}:${state.packets.length}:${newest?.id ?? 0}`;
      if (signature === signatureRef.current) return;
      signatureRef.current = signature;
      inFlight = true;
      void action("searchPackets", { query: previewQuery }, { timeoutMs: 15_000 }).then(
        (result) => {
          inFlight = false;
          if (sequence !== sequenceRef.current) return;
          if (generation !== useAppStore.getState().captureGeneration) return;
          if (result.ok) {
            setPreview({ status: "ready", query: previewQuery, matches: result.data.matches });
          } else {
            setPreview({ status: "error", query: previewQuery, message: result.error.message });
          }
        },
      );
    };
    const initialTimer = window.setTimeout(refresh, PREVIEW_DEBOUNCE_MS);
    const refreshTimer = window.setInterval(refresh, 400);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(refreshTimer);
    };
  }, [previewQuery, captureGeneration, editorSession]);

  const previewMatches =
    preview.status === "ready" && preview.query === previewQuery ? preview.matches : null;
  const previewSummary = useMemo<FilterPreviewSummary | null>(() => {
    if (!previewMatches) return null;
    let contentHits = 0;
    const samples: PacketSummary[] = [];
    for (const match of previewMatches) {
      contentHits += match.counts.strings + match.counts.json + match.counts.hex;
      if (samples.length < 3) {
        const packet = packetById.get(match.id);
        if (packet) samples.push(packet);
      }
    }
    return { matched: previewMatches.length, contentHits, samples };
  }, [previewMatches, packetById]);

  const resetPreview = useCallback(() => {
    setPreview((prev) => (prev.status === "idle" ? prev : { status: "idle" }));
  }, []);

  return { preview, previewSummary, resetPreview };
}
