import type { PacketDetail } from "@shared/contracts/models";
import { buildPacketRenderScene } from "@shared/minecraft";
import { Clapperboard, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { DIRECTION_META, stateLabel } from "@/renderer/lib/packets/protocol";
import { action } from "@/renderer/lib/platform/rpc";
import { PacketRenderStage } from "./PacketRenderStage";

type FullJsonState =
  | { detailId: number; status: "loading" }
  | { detailId: number; status: "ready"; value: unknown }
  | { detailId: number; status: "error"; message: string };

type ParsedJson = { ok: true; value: unknown } | { ok: false; message: string };

function parseJsonText(text: string): ParsedJson {
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, message: "No decoded fields are available for this packet." };
  }
  try {
    return { ok: true, value: JSON.parse(trimmed) as unknown };
  } catch (error) {
    return {
      ok: false,
      message: `The decoded packet JSON could not be parsed: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
}

/**
 * Render tab for Monitor packet details. Builds a version-agnostic Minecraft
 * visual scene from the decoded packet fields; when the 64 KB preview is
 * truncated it fetches the complete decoded JSON on the existing RPC.
 */
export function PacketRenderTab({
  detail,
  onUnsupported,
}: {
  detail: PacketDetail;
  onUnsupported?: () => void;
}) {
  const truncated = detail.preview.jsonTruncated;
  const [fullJson, setFullJson] = useState<FullJsonState | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: retryToken intentionally re-runs the full-JSON fetch
  useEffect(() => {
    if (!truncated) return;
    let cancelled = false;
    setFullJson({ detailId: detail.id, status: "loading" });
    void action("getPacketFullJson", { id: detail.id }).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setFullJson({
          detailId: detail.id,
          status: "error",
          message: result.error.message,
        });
        return;
      }
      const parsed = parseJsonText(result.data.json);
      if (!parsed.ok) {
        setFullJson({
          detailId: detail.id,
          status: "error",
          message: parsed.message,
        });
        return;
      }
      setFullJson({
        detailId: detail.id,
        status: "ready",
        value: parsed.value,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [detail.id, truncated, retryToken]);

  const parsed = useMemo<ParsedJson | null>(() => {
    if (!truncated) return parseJsonText(detail.preview.json);
    if (!fullJson || fullJson.detailId !== detail.id) return null;
    if (fullJson.status === "loading") return null;
    if (fullJson.status === "error") {
      return { ok: false, message: fullJson.message };
    }
    return { ok: true, value: fullJson.value };
  }, [truncated, detail.id, detail.preview.json, fullJson]);

  const scene = useMemo(() => {
    if (!parsed?.ok) return null;
    return buildPacketRenderScene({
      version: detail.version,
      state: detail.state,
      direction: detail.direction,
      name: detail.name,
      data: parsed.value,
    });
  }, [parsed, detail.version, detail.state, detail.direction, detail.name]);

  useEffect(() => {
    if (scene?.kind === "unsupported") onUnsupported?.();
  }, [scene, onUnsupported]);

  const loadingFull =
    truncated &&
    (fullJson === null || fullJson.detailId !== detail.id || fullJson.status === "loading");

  const toolbar = (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 py-2.5 sm:px-5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <Clapperboard className="size-3.5 shrink-0 text-cheese-soft" aria-hidden="true" />
        <span className="text-label font-medium text-cream-dim">
          {scene?.label ?? "Minecraft preview"}
        </span>
        <span className="truncate font-mono text-caption text-cream-faint">
          Java {detail.version} · {stateLabel(detail.state)} ·{" "}
          {DIRECTION_META[detail.direction].label.toLowerCase()}
        </span>
        {scene ? (
          <span className="rounded border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-micro uppercase tracking-wide text-cream-faint">
            {scene.kind.replace("_", " ")}
          </span>
        ) : null}
      </div>
      {truncated && fullJson?.detailId === detail.id && fullJson.status === "ready" ? (
        <span className="font-mono text-micro text-cream-faint">Full JSON loaded</span>
      ) : null}
    </div>
  );

  if (loadingFull) {
    return (
      <div
        role="tabpanel"
        id="detail-panel-render"
        aria-labelledby="detail-tab-render"
        aria-busy="true"
        className="flex min-h-0 flex-1 flex-col border-t border-line"
      >
        {toolbar}
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
          <Spinner className="size-5 text-cheese-soft" />
          <p className="text-label text-cream-dim">Loading the complete decoded JSON…</p>
          <p className="max-w-[340px] text-caption leading-snug text-cream-faint">
            The 64 KB preview is truncated, so Cheese is fetching the full packet fields to build an
            accurate render.
          </p>
        </div>
      </div>
    );
  }

  if (!parsed?.ok || !scene) {
    const message = parsed && !parsed.ok ? parsed.message : "This packet could not be rendered.";
    return (
      <div
        role="tabpanel"
        id="detail-panel-render"
        aria-labelledby="detail-tab-render"
        className="flex min-h-0 flex-1 flex-col border-t border-line"
      >
        {toolbar}
        <div
          role="alert"
          className="flex flex-1 flex-col items-center justify-center gap-2.5 px-6 py-10 text-center"
        >
          <TriangleAlert className="size-5 text-amber-300" aria-hidden="true" />
          <p className="text-title font-semibold text-cream">Couldn't render this packet</p>
          <p className="max-w-[380px] break-words text-label leading-relaxed text-cream-dim">
            {message}
          </p>
          {truncated ? (
            <Button
              variant="outline"
              size="sm"
              icon={<RefreshCw className="size-3.5" aria-hidden="true" />}
              onClick={() => setRetryToken((value) => value + 1)}
            >
              Try again
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div
      role="tabpanel"
      id="detail-panel-render"
      aria-labelledby="detail-tab-render"
      className="flex min-h-0 flex-1 flex-col border-t border-line"
    >
      {toolbar}
      <div className="min-h-0 flex-1 overflow-auto px-4 pb-6 pt-1 sm:px-5">
        <div className="mx-auto flex w-full max-w-[760px] flex-col gap-3">
          <PacketRenderStage scene={scene} />
          <div className="flex flex-wrap items-start gap-x-2 gap-y-1 text-caption leading-snug">
            <span className="shrink-0 font-medium text-cream">{scene.label}</span>
            {scene.note ? (
              <>
                <span className="text-cream-faint" aria-hidden="true">
                  ·
                </span>
                <span className="min-w-0 flex-1 text-cream-dim">{scene.note}</span>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
